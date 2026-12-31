import "server-only";
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import {
  articles,
  customerExternalIdentifiers,
  importRuns,
  invoiceLines,
  invoices,
  sourceDocumentLines,
  sourceDocuments,
} from "@/db/schema";
import { AUDIT_ACTIONS, recordAudit } from "@/lib/audit/record";
import { parseBiznisoftPdf, type ParsedDocument } from "@/lib/pdf/extract";
import { normalizePartnerCode } from "@/lib/commercial/externalIdentity.mjs";
import { normalizeArticleName } from "@/lib/catalog/articleName.mjs";
import type { DocumentOrigin, ValueProvenance } from "@/db/schema";
import { canonicalFromParsedDocument } from "@/lib/sync/contract/fromParsedDocument.mjs";
import { reevaluateReversalsForInvoice, registerStorno, settleWaitingReversals, type ReversalOutcome } from "@/lib/pdf/reversal";

/**
 * Ko izvršava uvoz.
 *
 * Korisnik nosi `id`; uređaj nosi `deviceId` i `kind: "device"`, i NE sme da
 * nosi `id`. Ta zabrana stoji i u `buildAuditEntry` i kao CHECK u bazi — bez
 * nje bi u tragu stajao čovek koji je uređaj registrovao, kao da je on uneo
 * dokument.
 */
export type IngestActor =
  | { id: string; name: string; role: string; kind?: "user"; deviceId?: undefined }
  | { id?: undefined; deviceId: string; name: string; role: string; kind: "device" };

/** Odbijeno knjiženje. Poruka je za ekran i ne sadrži podatke o kupcu. */
export class IngestError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = "IngestError";
  }
}

export type IngestOutcome =
  /** Isti fajl je već uvezen. Nije greška i ne menja ništa. */
  | { result: "duplicate_file"; sourceDocumentId: string }
  /** Drugi fajl tvrdi da je isti poslovni dokument. Obe verzije se čuvaju. */
  | { result: "business_key_conflict"; sourceDocumentId: string; conflictsWith: string }
  /** Dokument nije prošao proveru; vidljiv je kancelariji, prometa nema. */
  | {
      result: "quarantined";
      sourceDocumentId: string;
      status: string;
      /** Za storno sa odštampanom referencom: ishod veze sa originalom (docs/b2b/48). */
      reversal?: ReversalOutcome["status"];
    }
  /** Prošao, ali kupac nije mapiran — faktura još ne postoji. */
  | { result: "awaiting_customer_mapping"; sourceDocumentId: string; partnerCode: string }
  /**
   * Faktura sa istim poslovnim identitetom već postoji iz drugog izvora.
   *
   * Tipično raniji CSV uvoz iz knjigovodstva. NIJE `duplicate_file`: to bi
   * tvrdilo da je sadržaj isti, a sadržaj CSV zapisa se sa PDF-om ne može
   * dokazano uporediti — CSV ne čuva stavke onako kako ih čuva izvorni
   * dokument. Zato ide na ručni pregled.
   */
  | {
      result: "already_imported_other_source";
      sourceDocumentId: string | null;
      invoiceId: string;
    }
  /**
   * Isti otisak fajla, drugačiji potvrđen poslovni sadržaj.
   *
   * NIJE `duplicate_file`: to bi tvrdilo da je posao isti. Postojeća faktura se
   * ne dira i ceka ljudski pregled. `comparable: false` znaci da zatecen zapis
   * nema verifikovan semantic hash, pa se poredjenje uopste nije moglo izvesti
   * — to je druga tvrdnja od „sadrzaj se razlikuje".
   */
  | {
      result: "source_hash_content_mismatch";
      sourceDocumentId: string;
      comparable: boolean;
    }
  /** Prošao i proknjižen. */
  | { result: "ingested"; sourceDocumentId: string; invoiceId: string };

/**
 * Redigovana oznaka dokumenta za trag revizije i obaveštenja.
 *
 * Ceo broj dokumenta se NE upisuje: uz izdavaoca i datum on identifikuje
 * konkretnog kupca i posao. U tragu je dovoljan otisak — dokument se pronalazi
 * po `source_document_id`, koji je interni ključ.
 */
export function redactDocumentRef(doc: {
  fileHash: string;
  businessDocumentNumber?: string | null;
}): string {
  const tail = (doc.businessDocumentNumber ?? "").slice(-3);
  return `sd:${doc.fileHash.slice(0, 12)}${tail ? `/…${tail}` : ""}`;
}

/**
 * Da li je greška sudar sa zadatim jedinstvenim indeksom.
 *
 * Ide kroz `cause` lanac zato što ORM omotava izvornu grešku drajvera, pa
 * `code` i naziv ograničenja nisu na vrhu.
 *
 * Namerno se traži KONKRETAN indeks, a ne bilo koji `23505`: „neko drugi je
 * upravo uveo isti fajl" i „prekršeno neko drugo jedinstveno ograničenje" su
 * različite stvari, i drugu ne smemo prijaviti kao uredan duplikat.
 */
function isUniqueViolation(error: unknown, constraint: string): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth += 1) {
    const candidate = current as { code?: unknown; constraint_name?: unknown; cause?: unknown };
    if (candidate.code === "23505" && candidate.constraint_name === constraint) return true;
    current = candidate.cause;
  }
  return false;
}

/**
 * Uvozi jedan PDF.
 *
 * Tanak omotač: pročita dokument i preda ga `ingestParsedDocument`. Sve što se
 * tiče baze živi tamo, pa ručni upload i canonical put ne mogu da se raziđu.
 *
 * Delimičan uvoz je najgori mogući ishod — ostavio bi fakturu bez stavki ili
 * stavke bez fakture, a jedini ledger bi tiho postao netačan. Zato je ceo posao
 * jedna transakcija; granica je u funkciji ispod.
 */
export async function ingestBiznisoftPdf(
  input: { bytes: Uint8Array; fileName: string; issuerCode: string; runId?: number },
  actor: IngestActor,
): Promise<IngestOutcome> {
  const parsed = await parseBiznisoftPdf(input.bytes);

  /*
   * I ručni upload dobija VERIFIKOVAN semantic hash.
   *
   * Server ovde drži same bajtove i sam ih je pročitao, pa je hash njegov
   * nalaz, ne tvrdnja pošiljaoca — isti status kao na canonical putu.
   *
   * Bez ovoga bi svaki ručno uvezen dokument ostao bez otiska sadržaja, i
   * kasnija dostava sa uređaja ne bi imala sa čim da se uporedi. Tada bi
   * zaštita od „isti otisak fajla, drugačiji sadržaj" ili ćutala, ili svaki
   * uredan ponovni uvoz proglašavala nesaglasjem.
   *
   * `NULL` posle ovoga znači tačno jedno: red je nastao PRE P2. To je jedini
   * legitiman „nema dokaza za poređenje".
   */
  let verifiedSemanticHash: string | undefined;
  let canonicalizationVersion: number | undefined;
  let schemaVersion: number | undefined;
  if (parsed.validationStatus === "valid") {
    try {
      const canonical = canonicalFromParsedDocument(parsed, input.bytes, {
        issuerCode: input.issuerCode,
      });
      verifiedSemanticHash = canonical.semantic_hash;
      canonicalizationVersion = canonical.canonicalization_version;
      schemaVersion = canonical.schema_version;
    } catch {
      /*
       * Dokument koji čitač prihvata, a canonical oblik ne podnosi, i dalje se
       * uvozi — samo bez otiska sadržaja. Ručni upload je zatečeni put i ne sme
       * da počne da odbija dokumente zbog metapodatka koji ranije nije ni
       * postojao.
       */
      verifiedSemanticHash = undefined;
    }
  }

  return ingestParsedDocument(parsed, {
    fileName: input.fileName,
    issuerCode: input.issuerCode,
    runId: input.runId,
    origin: "manual_upload",
    verifiedSemanticHash,
    canonicalizationVersion,
    schemaVersion,
  }, actor);
}

/**
 * Metapodaci koje knjiženje dobija IZVAN pročitanog dokumenta.
 *
 * Svako polje ovde mora doći iz pouzdanog serverskog konteksta — sesije,
 * konfiguracije izvora ili pokrenutog prolaza. Nijedno se ne sme pročitati iz
 * dostavljenog sadržaja: `issuerCode` je opseg, a opseg koji sam sebe proglasi
 * nije opseg.
 */
export type IngestMeta = {
  /**
   * Ime pod kojim se dokument vodi u pregledu.
   *
   * Za ručni upload je stvarno ime fajla. Za canonical put je izvedena oznaka
   * bez ličnih podataka — kolona je `NOT NULL`, a ime fajla sa kancelarijskog
   * računara nema šta da traži u bazi.
   */
  fileName: string;
  issuerCode: string;
  runId?: number;

  /* --- Poreklo (P2) --- */

  /**
   * Odakle dokument dolazi. Podrazumevano `manual_upload`, jer je to jedini
   * put koji je postojao pre uređaja.
   */
  origin?: DocumentOrigin;
  /** Uređaj koji je dostavio zapis; samo za `origin: "device"`. */
  deliveredByDeviceId?: string | null;
  /**
   * Semantic hash koji je SERVER izračunao i potvrdio.
   *
   * `undefined` za ručni PDF upload — tamo canonical sadržaja nema, pa ni
   * hash-a. Nikad se ne prima od pošiljaoca: canonical put ga prosleđuje tek
   * pošto ga sam ponovo izračuna.
   */
  verifiedSemanticHash?: string;
  canonicalizationVersion?: number;
  schemaVersion?: number;
  /** Valuta i ODAKLE dolazi — uvek zajedno, kao i u bazi. */
  currency?: string;
  currencyProvenance?: ValueProvenance;
  tradeDate?: string | null;
  dateBasis?: string;
};

/**
 * Knjiženje jednog PROČITANOG dokumenta.
 *
 * Ovo je jedini transakcioni put za izvorne dokumente. `ingestBiznisoftPdf`
 * iznad samo parsira PDF i poziva ovu funkciju; canonical (JSON) put radi isto,
 * pošto svoj sadržaj prevede u isti pročitani oblik. Dva puta knjiženja bi
 * značila dve istine, i prvo neslaganje bi se videlo tek u poređenju sa
 * knjigovodstvom.
 *
 * Funkcija je INTERNA za server. Nije javni API i ne sme joj se pristupiti bez
 * postojeće provere dozvola pozivaoca — sama ne proverava nijednu.
 *
 * Ceo posao je JEDNA transakcija: izvorni dokument, njegove stavke, faktura i
 * trag revizije nastaju zajedno ili nikako.
 */
export async function ingestParsedDocument(
  parsed: ParsedDocument,
  input: IngestMeta,
  actor: IngestActor,
): Promise<IngestOutcome> {
  const db = getDb();

  /*
   * Idempotentnost po otisku SADRŽAJA, ne po imenu fajla.
   *
   * Ime se preimenuje i ne znači ništa; isti sadržaj je isti dokument. Provera
   * stoji i ovde i kao `UNIQUE` u bazi — ovde da odgovor bude čist „duplikat",
   * u bazi da dva paralelna uploada ne prođu oba.
   */
  const existing = await db
    .select({
      id: sourceDocuments.id,
      semanticHash: sourceDocuments.semanticHash,
    })
    .from(sourceDocuments)
    .where(eq(sourceDocuments.fileHash, parsed.fileHash))
    .limit(1);

  if (existing[0]) {
    /*
     * Isti otisak fajla NIJE bezuslovno isti posao.
     *
     * SHA-256 sudar je nezamisliv, ali otisak nije jedini put do ovog reda:
     * canonical put ga PRIMA kao tvrdnju izvora (server nema bajtove i ne može
     * je nezavisno proveriti — vidi granicu poverenja u docs/b2b/19 §3). Uređaj
     * koji prijavi tuđi `source_hash` uz svoj sadržaj bi tako dobio čist
     * „duplikat", a razlika bi zauvek ostala neprimećena.
     *
     * Zato: kada OBA zapisa imaju verifikovan semantic hash i oni se razlikuju,
     * ovo je nesaglasje, ne duplikat. Postojeća faktura se NE dira.
     */
    const postojeci = existing[0].semanticHash;
    const dostavljen = input.verifiedSemanticHash ?? null;

    if (postojeci && dostavljen && postojeci !== dostavljen) {
      await recordAudit({
        actor,
        action: AUDIT_ACTIONS.pdfSourceHashMismatch,
        entityType: "Izvorni dokument",
        entityId: existing[0].id,
        entityLabel: redactDocumentRef(parsed),
        // Bez ijednog hash-a u tragu: otisak tuđeg dokumenta je i sam podatak.
        reason:
          "Isti otisak fajla uz drugačiji potvrđen poslovni sadržaj. Postojeći dokument nije menjan.",
      });
      return {
        result: "source_hash_content_mismatch",
        sourceDocumentId: existing[0].id,
        /*
         * `comparable: true` znači da su OBA zapisa imala dokaz i da se
         * razlikuju. Bez ovog polja bi „nesaglasje" i „ne može se uporediti"
         * izgledali isto.
         */
        comparable: true,
      };
    }

    if (dostavljen && !postojeci) {
      /*
       * Zatečen zapis nema dokaz za poređenje.
       *
       * `semantic_hash` je `NULL` za sve što je uvezeno pre P2, i backfill
       * nagađanjem se ne radi. Ovo se NE sme prikazati kao potvrđeno poklapanje
       * sadržaja — jedino što se zna je da je otisak fajla isti.
       */
      await recordAudit({
        actor,
        action: AUDIT_ACTIONS.pdfSourceHashMismatch,
        entityType: "Izvorni dokument",
        entityId: existing[0].id,
        entityLabel: redactDocumentRef(parsed),
        reason:
          "Isti otisak fajla, ali zatečeni zapis nema potvrđen poslovni sadržaj za poređenje.",
      });
      return {
        result: "source_hash_content_mismatch",
        sourceDocumentId: existing[0].id,
        comparable: false,
      };
    }

    await recordAudit({
      actor,
      action: AUDIT_ACTIONS.pdfDuplicateSkipped,
      entityType: "Izvorni dokument",
      entityId: existing[0].id,
      entityLabel: redactDocumentRef(parsed),
      reason: "Isti fajl je već uvezen; ništa nije promenjeno.",
    });
    return { result: "duplicate_file", sourceDocumentId: existing[0].id };
  }

  const partnerCode = parsed.header.partnerCode.value;
  const docNumber = parsed.header.documentNumber.value;
  const code = partnerCode ? normalizePartnerCode(partnerCode) : null;

  const correlationId = randomUUID();

  try {
    return await db.transaction(async (tx) => {
    /*
     * Drugi fajl sa istim poslovnim ključem.
     *
     * Ne bira se „poslednji" — ni po datumu fajla, ni po redosledu uvoza. Obe
     * verzije se čuvaju, obe idu u ručni pregled, i NIJEDNA ne ulazi u ledger
     * dok čovek ne kaže koja važi.
     *
     * Pretraga je UNUTAR transakcije, zajedno sa upisom koji iz nje sledi. Van
     * transakcije bi između nalaza i upisa postojao prozor u kom neko drugi
     * proknjiži blizanca, pa bi „obe čekaju odluku" bilo tačno samo za jednu.
     */
    let conflictsWith: string[] = [];
    if (parsed.validationStatus === "valid" && docNumber) {
      const twins = await tx
        .select({ id: sourceDocuments.id })
        .from(sourceDocuments)
        .where(
          and(
            eq(sourceDocuments.issuerCode, input.issuerCode),
            eq(sourceDocuments.businessDocumentType, postedKindOf(parsed.documentKind)),
            eq(sourceDocuments.businessDocumentNumber, docNumber),
            ne(sourceDocuments.revisionStatus, "superseded"),
          ),
        );
      conflictsWith = twins.map((row) => row.id);
    }

    const conflictReason =
      conflictsWith.length > 0
        ? "Drugi fajl tvrdi da je isti poslovni dokument. Sistem ne bira — obe verzije čekaju odluku."
        : null;

    const [created] = await tx
      .insert(sourceDocuments)
      .values({
        fileHash: parsed.fileHash,
        fileName: input.fileName,
        pageCount: parsed.pageCount,
        lineCount: parsed.lines.length,
        issuerCode: input.issuerCode,
        businessDocumentType: parsed.documentKind as "faktura" | "knjizno_odobrenje" | "nepoznato",
        businessDocumentNumber: docNumber,
        externalPartnerCode: code,
        documentDate: parsed.header.documentDate.value,
        ingestionRunId: input.runId ?? null,
        parserVersion: parsed.parserVersion,
        validationStatus: parsed.validationStatus as "valid",
        validationDetail: parsed.validationDetail,
        revisionStatus: conflictsWith.length > 0 ? "conflict" : "original",
        conflictReason,
        manualReview:
          conflictsWith.length > 0 || parsed.validationStatus !== "valid"
            ? "pending"
            : "not_required",

        /*
         * Poreklo i verifikovani metapodaci — u ISTOJ transakciji kao dokument.
         *
         * Razdvojen upis bi ostavio prozor u kome dokument postoji a njegovo
         * poreklo ne, i taj prozor bi se video kao `legacy_unknown` na sasvim
         * novom redu.
         *
         * Ovo su podaci koji zavise od VERZIJE dokumenta; zato stoje ovde, a ne
         * na fakturi. Projekcija ih preuzima od verzije koja važi.
         */
        origin: input.origin ?? "manual_upload",
        deliveredByDeviceId: input.deliveredByDeviceId ?? null,
        semanticHash: input.verifiedSemanticHash ?? null,
        canonicalizationVersion: input.canonicalizationVersion ?? null,
        schemaVersion: input.schemaVersion ?? null,
        currency: input.currency ?? null,
        currencyProvenance: input.currencyProvenance ?? null,
        tradeDate: input.tradeDate ?? null,
        dateBasis: input.dateBasis ?? null,
      })
      .returning({ id: sourceDocuments.id });

    if (parsed.lines.length > 0) {
      await tx.insert(sourceDocumentLines).values(
        parsed.lines.map((line) => ({
          sourceDocumentId: created.id,
          lineNumber: line.lineNumber,
          articleCode: line.articleCode,
          description: line.description,
          unit: line.unit,
          quantity: line.quantity === null ? null : String(line.quantity),
          unitPrice: line.unitPrice === null ? null : String(line.unitPrice),
          discountPercent: String(line.discountPercent ?? 0),
          taxPercent: line.taxPercent === null ? null : String(line.taxPercent),
          taxAmount: line.taxAmount === null ? null : String(line.taxAmount),
          grossAmount: line.grossAmount === null ? null : String(line.grossAmount),
          rawCells: line.raw,
          lineStatus: line.status,
        })),
      );
    }

    await recordAudit(
      {
        actor,
        action: AUDIT_ACTIONS.pdfIngested,
        entityType: "Izvorni dokument",
        entityId: created.id,
        // Redigovano: bez naziva kupca, PIB-a i celog broja dokumenta.
        entityLabel: redactDocumentRef({ ...parsed, businessDocumentNumber: docNumber }),
        after: {
          status: parsed.validationStatus,
          stavki: parsed.lines.length,
          strana: parsed.pageCount,
          parser: parsed.parserVersion,
        },
        reason: conflictReason ?? parsed.validationDetail ?? "Dokument uvezen.",
        correlationId,
      },
      tx,
    );

    if (conflictsWith.length > 0) {
      /*
       * Sudar karantinira i RANIJU verziju, u istoj transakciji.
       *
       * Bez ovoga bi već proknjižena verzija ostala `original` i nastavila da
       * ulazi u promet, dok ekran piše „sudar, čeka odluku". Čovek bi gledao
       * poruku da odluka nije doneta, a izveštaj bi već računao jednu stranu
       * spora. Njena faktura se NE briše — samo prestaje da ulazi u ledger dok
       * se sudar ne razreši.
       */
      await tx
        .update(sourceDocuments)
        .set({
          revisionStatus: "conflict",
          conflictReason,
          manualReview: "pending",
          updatedAt: sql`now()`,
        })
        .where(inArray(sourceDocuments.id, conflictsWith));

      return {
        result: "business_key_conflict" as const,
        sourceDocumentId: created.id,
        conflictsWith: conflictsWith[0],
      };
    }

    if (parsed.validationStatus !== "valid" || !partnerCode) {
      /*
       * Storno se ne knjiži kao faktura. Ako nosi odštampanu referencu,
       * beleži se veza sa originalom; potpuno storno sa dokazanom vezom
       * isključuje original iz prometa (docs/b2b/48).
       */
      const reversal =
        parsed.documentKind === "storno"
          ? await registerStorno(
              tx,
              {
                stornoSourceDocumentId: created.id,
                issuerCode: input.issuerCode,
                originalNumber: parsed.header.reversesDocumentNumber?.value ?? null,
                originalDate: parsed.header.reversesDocumentDate?.value ?? null,
              },
              actor,
            )
          : null;
      return {
        result: "quarantined" as const,
        sourceDocumentId: created.id,
        status: parsed.validationStatus,
        ...(reversal ? { reversal: reversal.status } : {}),
      };
    }

    /*
     * Kupac se razrešava EXACT, po (izvor, izdavalac, šifra).
     *
     * Nemapirana šifra ne pravi kupca i ne pravi fakturu. Automatsko otvaranje
     * kupca po šifri sa fakture značilo bi da promet ulazi u ledger pre nego
     * što je iko potvrdio čiji je — a to se ispravlja teže nego što se čeka.
     */
    const customerId = await resolveMappedCustomer(tx, {
      issuerCode: input.issuerCode,
      externalPartnerCode: code!,
    });

    if (!customerId) {
      // Šifra ulazi u red za ručno razrešavanje, ako već nije tamo.
      await tx
        .insert(customerExternalIdentifiers)
        .values({
          sourceSystem: "biznisoft",
          issuerCode: input.issuerCode,
          externalPartnerCode: code!,
          status: "unmapped",
          createdBy: actor.id,
        })
        .onConflictDoNothing();

      await tx
        .update(sourceDocuments)
        .set({ manualReview: "pending", updatedAt: sql`now()` })
        .where(eq(sourceDocuments.id, created.id));

      return {
        result: "awaiting_customer_mapping" as const,
        sourceDocumentId: created.id,
        partnerCode: code!,
      };
    }

      /*
       * Faktura sa istim poslovnim identitetom već postoji iz drugog izvora.
       *
       * Najčešće raniji CSV uvoz iz knjigovodstva. Bez ove provere bi upis
       * udario u `invoices_identity_key` i celu transakciju poništio, pa bi
       * operater dobio poruku da dokument nije pročitan — a pročitan je
       * savršeno, samo je već knjižen drugim putem.
       *
       * Dokument se ČUVA, u stanju sudara i na ručnom pregledu: postojeća
       * faktura se ne dira, druga se ne pravi, i nijedan red prometa se ne
       * menja. Ne zove se `duplicate_file` jer se sadržaj CSV zapisa i PDF-a
       * ne može dokazano uporediti.
       */
      const postojeca = await existingInvoiceFor(tx, {
        issuerCode: input.issuerCode,
        kind: postedKindOf(parsed.documentKind),
        number: docNumber!,
        year: Number((parsed.header.documentDate.value ?? "0000").slice(0, 4)),
      });
      if (postojeca) {
        await tx
          .update(sourceDocuments)
          .set({
            revisionStatus: "conflict",
            conflictReason:
              "Faktura sa istim poslovnim identitetom već postoji iz drugog izvora. " +
              "Sadržaj se ne može automatski uporediti — potreban je ručni pregled.",
            manualReview: "pending",
            updatedAt: sql`now()`,
          })
          .where(eq(sourceDocuments.id, created.id));

        return {
          result: "already_imported_other_source" as const,
          sourceDocumentId: created.id,
          invoiceId: postojeca,
        };
      }

      const invoiceId = await postSourceDocument(tx, created.id, customerId, actor);

      return {
        result: "ingested" as const,
        sourceDocumentId: created.id,
        invoiceId,
      };
    });
  } catch (error) {
    /*
     * Isti fajl je stigao dvaput ISTOVREMENO.
     *
     * Provera duplikata na početku vidi stanje pre svog upisa, pa dva
     * paralelna uvoza istog sadržaja oba prođu kroz nju. Jedinstveni indeks
     * potom propušta tačno jedan — to je ispravan ishod po podacima, ali je
     * gubitnik do sada dobijao sirovu grešku baze i rušio ceo grupni uvoz.
     *
     * Ovde se ta greška prevodi u isti uredan odgovor koji bi dobio i da je
     * stigao sekundu kasnije.
     */
    if (isUniqueViolation(error, "source_documents_file_hash_key")) {
      const twin = await db
        .select({ id: sourceDocuments.id })
        .from(sourceDocuments)
        .where(eq(sourceDocuments.fileHash, parsed.fileHash))
        .limit(1);
      if (twin[0]) {
        await recordAudit({
          actor,
          action: AUDIT_ACTIONS.pdfDuplicateSkipped,
          entityType: "Izvorni dokument",
          entityId: twin[0].id,
          entityLabel: redactDocumentRef(parsed),
          reason: "Isti fajl je uvezen istovremeno drugim prolazom; ništa nije promenjeno.",
        });
        return { result: "duplicate_file", sourceDocumentId: twin[0].id };
      }
    }

    /*
     * Trka sa paralelnim uvozom iz drugog izvora.
     *
     * Provera iznad gleda stanje pre svog upisa, pa CSV uvoz koji se dogodi u
     * međuvremenu i dalje može da pogodi `invoices_identity_key`. Transakcija
     * je tada poništena i izvorni dokument ne postoji — ali ishod mora ostati
     * razumljiv, a ne "PDF nije pročitan".
     */
    if (isUniqueViolation(error, "invoices_identity_key") && docNumber) {
      const postojeca = await db
        .select({ id: invoices.id })
        .from(invoices)
        .where(
          and(
            eq(invoices.companyId, input.issuerCode),
            eq(invoices.documentKind, postedKindOf(parsed.documentKind)),
            eq(invoices.number, docNumber),
            eq(invoices.year, Number((parsed.header.documentDate.value ?? "0000").slice(0, 4))),
          ),
        )
        .limit(1);
      if (postojeca[0]) {
        return {
          result: "already_imported_other_source",
          sourceDocumentId: null,
          invoiceId: postojeca[0].id,
        };
      }
    }

    throw error;
  }
}

/** Tip transakcije koji Drizzle daje `db.transaction`. */
type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

/**
 * Postojeća faktura sa istim poslovnim identitetom.
 *
 * Identitet je `(pravno lice, vrsta, broj, godina)` — isti ključ koji nosi
 * `invoices_identity_key`. Provera se radi UNAPRED, da bi ishod bio odluka a
 * ne uhvaćen izuzetak: uhvaćen izuzetak bi značio poništenu transakciju i
 * dokument koji nigde nije zabeležen.
 */
async function existingInvoiceFor(
  tx: Tx,
  key: { issuerCode: string; kind: PostedKind; number: string; year: number },
): Promise<string | null> {
  const rows = await tx
    .select({ id: invoices.id })
    .from(invoices)
    .where(
      and(
        eq(invoices.companyId, key.issuerCode),
        eq(invoices.documentKind, key.kind),
        eq(invoices.number, key.number),
        eq(invoices.year, key.year),
      ),
    )
    .limit(1);
  return rows[0]?.id ?? null;
}

/** Kupac po tačnoj šifri partnera. Bez fuzzy poklapanja, bez naziva. */
async function resolveMappedCustomer(
  tx: Tx,
  key: { issuerCode: string; externalPartnerCode: string },
): Promise<string | null> {
  const rows = await tx
    .select({ customerId: customerExternalIdentifiers.customerId })
    .from(customerExternalIdentifiers)
    .where(
      and(
        eq(customerExternalIdentifiers.sourceSystem, "biznisoft"),
        eq(customerExternalIdentifiers.issuerCode, key.issuerCode),
        eq(customerExternalIdentifiers.externalPartnerCode, key.externalPartnerCode),
        eq(customerExternalIdentifiers.status, "mapped"),
      ),
    )
    .limit(1);
  return rows[0]?.customerId ?? null;
}

/**
 * Knjiži jedan izvorni dokument u postojeće `invoices` / `invoice_lines`.
 *
 * Čita iz SAČUVANIH stavki, ne iz PDF-a. Zahvaljujući tome se original posle
 * uvoza više nikad ne otvara — ni kada se kupac mapira mesecima kasnije — pa
 * fajl ne mora da se čuva u sistemu.
 *
 * Ovo je JEDINO mesto koje pravi fakturu iz PDF-a. Druga putanja knjiženja bi
 * značila dva pravila za istu stvar i tiho razilaženje ledgera.
 */
async function postSourceDocument(
  tx: Tx,
  sourceDocumentId: string,
  customerId: string,
  actor: IngestActor,
): Promise<string> {
  const docs = await tx
    .select()
    .from(sourceDocuments)
    .where(eq(sourceDocuments.id, sourceDocumentId))
    .limit(1);
  const doc = docs[0];
  if (!doc) throw new IngestError("Izvorni dokument ne postoji.", "not_found");

  /*
   * Knjiženje se odbija za sve što nije čist original.
   *
   * Ista pravila stoje i kao CHECK u bazi i kao uslov u pogledu ledgera; ovde
   * postoje da bi poruka bila razumljiva, ne da bi bila jedina odbrana.
   */
  if (doc.invoiceId) {
    throw new IngestError("Dokument je već proknjižen.", "already_posted");
  }
  if (doc.validationStatus !== "valid") {
    throw new IngestError("Nevalidan dokument se ne knjiži.", "not_valid");
  }
  if (doc.revisionStatus !== "original") {
    throw new IngestError("Zamenjen ili sporan dokument se ne knjiži.", "not_original");
  }
  if (!doc.businessDocumentNumber || !doc.documentDate) {
    throw new IngestError("Dokument bez broja ili datuma se ne knjiži.", "incomplete");
  }

  /*
   * Odbrana u dubini: dva izvorna dokumenta ne smeju napraviti dve fakture za
   * isti poslovni dokument. Ograničenje `invoices_identity_key` to sprečava i
   * u bazi; ovde postoji da poruka bude razumljiva.
   */
  const kind = postedKindOf(doc.businessDocumentType);
  const sign = signOf(kind);
  const zauzeta = await existingInvoiceFor(tx, {
    issuerCode: doc.issuerCode,
    kind,
    number: doc.businessDocumentNumber,
    year: Number(doc.documentDate.slice(0, 4)),
  });
  if (zauzeta) {
    throw new IngestError(
      "Faktura sa istim poslovnim identitetom već postoji.",
      "invoice_exists",
    );
  }

  const lines = await tx
    .select()
    .from(sourceDocumentLines)
    .where(eq(sourceDocumentLines.sourceDocumentId, sourceDocumentId))
    .orderBy(sourceDocumentLines.lineNumber);

  if (lines.length === 0) {
    throw new IngestError("Dokument bez stavki se ne knjiži.", "no_lines");
  }

  const net = sign * lines.reduce((sum, l) => sum + netOf(l), 0);
  const tax = sign * lines.reduce((sum, l) => sum + Number(l.taxAmount ?? 0), 0);
  const gross = sign * lines.reduce((sum, l) => sum + Number(l.grossAmount ?? 0), 0);

  const [invoice] = await tx
    .insert(invoices)
    .values({
      companyId: doc.issuerCode,
      documentKind: kind,
      sourceDocumentType: kind === "knjizno_odobrenje" ? "Dokument o smanjenju" : "Račun-otpremnica",
      number: doc.businessDocumentNumber,
      year: Number(doc.documentDate.slice(0, 4)),
      issuedOn: doc.documentDate,
      customerId,
      netAmount: String(round2(net)),
      taxAmount: String(round2(tax)),
      totalAmount: String(round2(gross)),

      /*
       * Projekcija preuzima poreklo, valutu i datume od IZVORNOG DOKUMENTA
       * koji je knjiži — ne od pozivaoca.
       *
       * `doc` je red koji je upravo proglašen važećim. Kada čovek kasnije
       * izabere drugu verziju, `retargetInvoice` prepisuje i ova polja zajedno
       * sa stavkama; inače bi faktura nosila valutu jedne, a iznose druge
       * verzije.
       */
      origin: doc.origin,
      currency: doc.currency,
      currencyProvenance: doc.currencyProvenance,
      tradeDate: doc.tradeDate,
      dateBasis: doc.dateBasis,
    })
    .returning({ id: invoices.id });

  for (const line of lines) {
    /*
     * Nepoznata šifra artikla NE blokira fakturu, ali se ni ne progutа.
     *
     * Artikal se upisuje u postojeći registar `articles`, pa ga zatiče
     * postojeći red za mapiranje na katalog. Bez ovoga bi se šifra videla samo
     * kao tekst na stavci i nikada ne bi stigla ni do jednog ekrana.
     */
    await tx.insert(invoiceLines).values({
      invoiceId: invoice.id,
      lineNumber: line.lineNumber,
      articleId: await ensureArticle(tx, line),
      articleCode: line.articleCode ?? "",
      description: line.description,
      quantity: String(sign * Number(line.quantity ?? 0)),
      unitPrice: String(line.unitPrice ?? 0),
      discountPercent: String(line.discountPercent ?? 0),
      taxPercent: String(line.taxPercent ?? 0),
      lineAmount: String(round2(sign * netOf(line))),
    });
  }

  await tx
    .update(sourceDocuments)
    .set({
      invoiceId: invoice.id,
      manualReview: "not_required",
      updatedAt: sql`now()`,
    })
    .where(eq(sourceDocuments.id, sourceDocumentId));

  await recordAudit(
    {
      actor,
      action: AUDIT_ACTIONS.pdfPosted,
      entityType: "Izvorni dokument",
      entityId: sourceDocumentId,
      entityLabel: redactDocumentRef(doc),
      after: { invoiceId: invoice.id, stavki: lines.length },
      reason: "Dokument proknjižen u fakture.",
    },
    tx,
  );

  // Storno koje je stiglo pre originala sada se ocenjuje (docs/b2b/48). Storno poništava samo fakturu.
  if (kind === "faktura") {
    await settleWaitingReversals(tx, { issuerCode: doc.issuerCode, number: doc.businessDocumentNumber }, actor);
  }

  return invoice.id;
}

/**
 * Artikal iz stavke, upisan u registar ako ga još nema.
 *
 * Nepoznata šifra ne blokira fakturu, ali se ni ne proguta: upisuje se u
 * postojeći `articles`, pa je zatiče postojeći red za mapiranje na katalog.
 * Postojeći naziv se NE prepisuje — katalog je merodavniji od naziva na
 * jednoj fakturi.
 */
async function ensureArticle(
  tx: Tx,
  line: { articleCode: string | null; description: string | null; unit: string | null },
): Promise<string | null> {
  if (!line.articleCode) return null;
  await tx
    .insert(articles)
    .values({
      code: line.articleCode,
      // „40-405L“ → „40-40 5L“ (vlasnik 2026-12-08); stavka dokumenta zadržava izvorni tekst.
      name: (line.description ? normalizeArticleName(line.description) : "") || line.articleCode,
      unit: line.unit,
    })
    .onConflictDoNothing();
  const found = await tx
    .select({ id: articles.id })
    .from(articles)
    .where(eq(articles.code, line.articleCode))
    .limit(1);
  return found[0]?.id ?? null;
}

/**
 * Neto stavke iz sačuvanih vrednosti.
 *
 * Bruto sa dokumenta sadrži PDV, a `invoice_lines.line_amount` je osnovica, pa
 * se oduzima odštampani iznos poreza umesto da se osnovica ponovo računa iz
 * količine i cene. Ponovno računanje bi na dužim dokumentima davalo drugi
 * zaokruženi zbir od onog koji piše na papiru.
 */
function netOf(line: { grossAmount: string | null; taxAmount: string | null }): number {
  return Number(line.grossAmount ?? 0) - Number(line.taxAmount ?? 0);
}

/**
 * Vrsta pod kojom se izvorni dokument knjiži (2026-11-12).
 *
 * Do sada je postojala samo faktura. Knjižno odobrenje je drugi dokument koji se knjiži: isti
 * put, ista pravila (original, bez pregleda, mapiran kupac), ali sopstvena vrsta i predznak.
 * Sve ostalo (storno, nepoznato) se ionako ne knjiži — `validationStatus` nije `valid`.
 */
type PostedKind = "faktura" | "knjizno_odobrenje";
function postedKindOf(kind: string | null | undefined): PostedKind {
  return kind === "knjizno_odobrenje" ? "knjizno_odobrenje" : "faktura";
}

/**
 * Knjižno odobrenje SMANJUJE promet: odštampani iznosi su pozitivni, u `invoices` ulaze sa
 * minusom (iznos i količina), kao i svaki drugi negativni dokument — `summarize` ga po vrsti
 * svrstava u korekcije vrednosti, ne u prodaju ni u povrat robe.
 */
function signOf(kind: PostedKind): 1 | -1 {
  return kind === "knjizno_odobrenje" ? -1 : 1;
}

/**
 * Knjiži dokumente koji su čekali mapiranje šifre partnera.
 *
 * Poziva se pošto čovek poveže šifru sa kupcem. Sam ne odlučuje ništa: ako
 * šifra i dalje nije `mapped`, ne knjiži se ništa.
 */
export async function postAwaitingMapping(
  key: { issuerCode: string; externalPartnerCode: string },
  actor: IngestActor,
): Promise<{ posted: string[]; failed: { sourceDocumentId: string; reason: string }[] }> {
  const db = getDb();
  const code = normalizePartnerCode(key.externalPartnerCode);

  return db.transaction(async (tx) => {
    const customerId = await resolveMappedCustomer(tx, {
      issuerCode: key.issuerCode,
      externalPartnerCode: code,
    });
    if (!customerId) {
      throw new IngestError(
        "Šifra partnera nije povezana sa kupcem — nema šta da se knjiži.",
        "not_mapped",
      );
    }

    const waiting = await tx
      .select({ id: sourceDocuments.id })
      .from(sourceDocuments)
      .where(
        and(
          eq(sourceDocuments.issuerCode, key.issuerCode),
          eq(sourceDocuments.externalPartnerCode, code),
          eq(sourceDocuments.validationStatus, "valid"),
          eq(sourceDocuments.revisionStatus, "original"),
          isNull(sourceDocuments.invoiceId),
        ),
      )
      .orderBy(sourceDocuments.documentDate);

    const posted: string[] = [];
    const failed: { sourceDocumentId: string; reason: string }[] = [];
    for (const row of waiting) {
      try {
        await postSourceDocument(tx, row.id, customerId, actor);
        posted.push(row.id);
      } catch (error) {
        /*
         * Jedan neknjiživ dokument ne ruši ceo prolaz, ali se ni ne prećutkuje.
         * Poruka je iz `IngestError` — bez naziva kupca i bez broja dokumenta.
         */
        if (!(error instanceof IngestError)) throw error;
        failed.push({ sourceDocumentId: row.id, reason: error.message });
      }
    }
    return { posted, failed };
  });
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Otvara `import_runs` zapis za jedan prolaz uvoza. */
export async function openIngestionRun(
  input: { fileName: string; fileHash: string },
  actor: IngestActor,
): Promise<number | null> {
  const db = getDb();
  const rows = await db
    .insert(importRuns)
    .values({
      fileName: input.fileName,
      fileHash: input.fileHash,
      status: "u_toku",
      startedBy: actor.id,
    })
    .onConflictDoNothing()
    .returning({ id: importRuns.id });
  return rows[0]?.id ?? null;
}

/**
 * Zatvara `import_runs` zapis ručnog PDF uvoza ishodom tog fajla.
 *
 * Ranije je zapis ostajao „u toku“ sa nulama zauvek (revizija 2026-10-11, B2):
 * istorija uvoza nije govorila šta je prošlo. Ishod ide u status i brojeve;
 * poruka je opis ishoda, nikad tekst dokumenta ni stack trace.
 */
export async function closeIngestionRun(
  runId: number | null | undefined,
  outcome: IngestOutcome | { result: "error" },
): Promise<void> {
  if (!runId) return;
  const db = getDb();
  let lines = 0;
  if ("sourceDocumentId" in outcome && outcome.sourceDocumentId) {
    const [row] = await db
      .select({ n: sourceDocuments.lineCount })
      .from(sourceDocuments)
      .where(eq(sourceDocuments.id, outcome.sourceDocumentId))
      .limit(1);
    lines = row?.n ?? 0;
  }
  const r = outcome.result;
  // Čeka samo povezivanje kupca = upozorenje; karantin i sudari traže pregled = greška (sačuvano, bez knjiženja).
  const status =
    r === "ingested"
      ? "uspesno"
      : r === "duplicate_file"
        ? "preskoceno_duplikat"
        : r === "awaiting_customer_mapping"
          ? "uspesno_sa_upozorenjima"
          : "greska";
  const message: Record<string, string> = {
    ingested: "Proknjiženo.",
    duplicate_file: "Isti fajl je već uvezen.",
    awaiting_customer_mapping: "Sačuvano; čeka povezivanje šifre partnera sa kupcem.",
    business_key_conflict: "Drugi fajl tvrdi isti broj dokumenta — na pregledu (Izvorni dokumenti).",
    already_imported_other_source: "Već knjiženo iz drugog izvora — na pregledu.",
    quarantined: "Sačuvano bez knjiženja — na pregledu (Izvorni dokumenti).",
    source_hash_content_mismatch: "Sadržaj se ne slaže sa otiskom — na pregledu.",
    error: "Fajl nije pročitan.",
  };
  await db
    .update(importRuns)
    .set({
      status,
      rowsRead: lines,
      rowsValid: r === "ingested" ? lines : 0,
      rowsWarning: status === "uspesno_sa_upozorenjima" ? lines : 0,
      rowsInvalid: status === "greska" ? lines : 0,
      invoicesCreated: r === "ingested" ? 1 : 0,
      finishedAt: new Date(),
      message: message[r] ?? "Obrađeno.",
    })
    .where(and(eq(importRuns.id, runId), eq(importRuns.status, "u_toku")));
}

/**
 * Pregled izvornih dokumenata za portal.
 *
 * Vraća SAMO interna polja: otisak, status, broj stavki, šifru partnera. Naziv
 * kupca, PIB i adresa se ovde ne izvlače — ekran ih nema odakle prikazati, pa
 * ne mogu ni da procure u snimak ekrana ni u izveštaj.
 */
export type SourceDocumentView = {
  id: string;
  fileHash: string;
  fileName: string;
  pageCount: number;
  lineCount: number;
  issuerCode: string;
  externalPartnerCode: string | null;
  documentDate: string | null;
  validationStatus: string;
  validationDetail: string | null;
  revisionStatus: string;
  conflictReason: string | null;
  manualReview: string;
  invoiceId: string | null;
  /** Broj računa iz dokumenta (BizniSoft), npr. „26-RN021001455“. */
  businessDocumentNumber: string | null;
  /** Kupac: sa proknjižene fakture, inače preko povezane šifre partnera; `null` dok šifra nije povezana. */
  customerName: string | null;
  createdAt: Date;
  /** Storno: stanje veze sa originalom (docs/b2b/48); `null` za ostale. */
  stornoStatus: string | null;
  /** Original isključen iz prometa primenjenim stornom. */
  reversed: boolean;
};

/** Najviše redova liste izvornih dokumenata; ekran kaže kada je lista odsečena. */
export const SOURCE_DOCUMENT_LIST_LIMIT = 200;

export async function listSourceDocuments(filter?: {
  validationStatus?: string;
  revisionStatus?: string;
  manualReview?: string;
  onlyUnposted?: boolean;
  /** Broj računa (deo), tačna šifra partnera ili deo naziva kupca. */
  search?: string;
  limit?: number;
}): Promise<SourceDocumentView[]> {
  const db = getDb();
  const conditions = [];
  // Kolone spoljnog upita su NAMERNO pune („source_documents.…“): Drizzle u upitu
  // nad jednom tabelom piše `${kolona}` bez imena tabele, pa bi u podupitu
  // `x.issuer_code = issuer_code` poredio x sam sa sobom i vratio tuđeg kupca.
  const customerName = sql<string | null>`coalesce(
    (SELECT c.name FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE i.id = source_documents.invoice_id),
    (SELECT c.name FROM customer_external_identifiers x JOIN customers c ON c.id = x.customer_id
      WHERE x.status = 'mapped' AND x.source_system = 'biznisoft' AND x.issuer_code = source_documents.issuer_code
        AND x.external_partner_code = source_documents.external_partner_code LIMIT 1))`;
  const q = (filter?.search ?? "").trim().slice(0, 80);
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    conditions.push(sql`(${sourceDocuments.businessDocumentNumber} ILIKE ${like}
      OR ${sourceDocuments.externalPartnerCode} = ${q}
      OR ${customerName} ILIKE ${like})`);
  }
  if (filter?.validationStatus) {
    conditions.push(eq(sourceDocuments.validationStatus, filter.validationStatus as "valid"));
  }
  if (filter?.revisionStatus) {
    conditions.push(eq(sourceDocuments.revisionStatus, filter.revisionStatus as "original"));
  }
  if (filter?.manualReview) {
    conditions.push(eq(sourceDocuments.manualReview, filter.manualReview as "pending"));
  }
  if (filter?.onlyUnposted) conditions.push(isNull(sourceDocuments.invoiceId));

  const rows = await db
    .select({
      id: sourceDocuments.id,
      fileHash: sourceDocuments.fileHash,
      fileName: sourceDocuments.fileName,
      pageCount: sourceDocuments.pageCount,
      lineCount: sourceDocuments.lineCount,
      issuerCode: sourceDocuments.issuerCode,
      externalPartnerCode: sourceDocuments.externalPartnerCode,
      documentDate: sourceDocuments.documentDate,
      validationStatus: sourceDocuments.validationStatus,
      validationDetail: sourceDocuments.validationDetail,
      revisionStatus: sourceDocuments.revisionStatus,
      conflictReason: sourceDocuments.conflictReason,
      manualReview: sourceDocuments.manualReview,
      invoiceId: sourceDocuments.invoiceId,
      businessDocumentNumber: sourceDocuments.businessDocumentNumber,
      customerName,
      createdAt: sourceDocuments.createdAt,
      /** Za storno: stanje veze sa originalom (docs/b2b/48); `null` za ostale. */
      stornoStatus: sql<string | null>`(SELECT r.status::text FROM invoice_reversals r WHERE r.storno_source_document_id = source_documents.id)`,
      /** Original koji je primenjenim stornom isključen iz prometa. */
      reversed: sql<boolean>`EXISTS (SELECT 1 FROM invoice_reversals r WHERE r.original_source_document_id = source_documents.id AND r.status = 'applied')`,
    })
    .from(sourceDocuments)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(sourceDocuments.createdAt))
    .limit(filter?.limit ?? SOURCE_DOCUMENT_LIST_LIMIT);
  return rows;
}

/** Zbir dokumenata po ishodu — brojevi za zaglavlje ekrana. */
export async function countSourceDocuments(): Promise<Record<string, number>> {
  const db = getDb();
  const rows = await db.execute<{ kljuc: string; broj: number }>(sql`
    SELECT 'validation:' || validation_status AS kljuc, count(*)::int AS broj
      FROM source_documents GROUP BY validation_status
    UNION ALL
    SELECT 'revision:' || revision_status, count(*)::int
      FROM source_documents GROUP BY revision_status
    UNION ALL
    SELECT 'review:pending', count(*)::int
      FROM source_documents WHERE manual_review = 'pending'
    UNION ALL
    SELECT 'unposted', count(*)::int
      FROM source_documents WHERE invoice_id IS NULL AND validation_status = 'valid'
  `);
  return Object.fromEntries(rows.map((r) => [r.kljuc, r.broj]));
}

/**
 * Razrešenje sudara: čovek kaže koja verzija važi.
 *
 * Sistem ne bira — ni po datumu fajla, ni po redosledu uvoza. Stara verzija
 * postaje `superseded` i time ispada iz ledgera; nova ostaje `original`.
 * Nijedan raniji zapis se ne briše i ne prepisuje.
 */
export async function resolveDocumentRevision(
  input: { supersededId: string; supersedingId: string; reason: string },
  actor: IngestActor,
): Promise<{ invoiceId: string | null; posted: boolean }> {
  const reason = input.reason.trim();
  if (reason.length < 3) {
    throw new IngestError("Razrešenje traži razlog (najmanje 3 znaka).", "missing_reason");
  }
  if (input.supersededId === input.supersedingId) {
    throw new IngestError("Dokument ne može sam sebe da zameni.", "self_reference");
  }

  const db = getDb();
  return db.transaction(async (tx) => {
    const loser = await loadDocument(tx, input.supersededId);
    const winner = await loadDocument(tx, input.supersedingId);
    if (winner.validationStatus !== "valid") {
      throw new IngestError(
        "Verzija koja nije prošla proveru ne može biti proglašena važećom.",
        "not_valid",
      );
    }

    const stamp = {
      manualReview: "resolved" as const,
      manualReviewNote: reason,
      manualReviewBy: actor.id,
      manualReviewAt: new Date(),
      updatedAt: sql`now()`,
    };

    /*
     * 1. Ranija verzija ispada iz prometa i OTPUŠTA fakturu.
     *
     * `invoice_id` se oslobađa zato što je faktura jedan poslovni dokument, a
     * ne kopija fajla: postoji tačno jedna i sada pripada verziji koja važi.
     * Sam zapis ranije verzije, njene stavke i njen otisak ostaju netaknuti —
     * `superseded_by_id` vodi na naslednika, pa se lanac čita unazad.
     */
    const inheritedInvoiceId = loser.invoiceId;
    await tx
      .update(sourceDocuments)
      .set({
        ...stamp,
        revisionStatus: "superseded",
        supersededById: input.supersedingId,
        revisionConfirmedBy: actor.id,
        revisionConfirmedAt: new Date(),
        invoiceId: null,
      })
      .where(eq(sourceDocuments.id, input.supersededId));

    /*
     * 2. Ostale sporne verzije istog poslovnog dokumenta takođe ispadaju.
     *
     * Bez ovog koraka bi treća verzija ostala u `conflict` dok pobednik već
     * ulazi u promet — stanje u kom ekran tvrdi da spor traje, a izveštaj se
     * ponaša kao da je rešen.
     */
    if (winner.businessDocumentNumber) {
      await tx
        .update(sourceDocuments)
        .set({
          ...stamp,
          revisionStatus: "superseded",
          supersededById: input.supersedingId,
          revisionConfirmedBy: actor.id,
          revisionConfirmedAt: new Date(),
          invoiceId: null,
        })
        .where(
          and(
            eq(sourceDocuments.issuerCode, winner.issuerCode),
            eq(sourceDocuments.businessDocumentNumber, winner.businessDocumentNumber),
            ne(sourceDocuments.revisionStatus, "superseded"),
            ne(sourceDocuments.id, input.supersedingId),
          ),
        );
    }

    // 3. Pobednik postaje važeća verzija.
    await tx
      .update(sourceDocuments)
      .set({
        revisionStatus: "original",
        supersedesId: input.supersededId,
        conflictReason: null,
        updatedAt: sql`now()`,
      })
      .where(eq(sourceDocuments.id, input.supersedingId));

    /*
     * 4. Knjiženje TAČNO JEDNOM.
     *
     * Tri slučaja, i nijedan ne sme napraviti drugu fakturu:
     *   - pobednik je već proknjižen  → ništa;
     *   - faktura je nasleđena od ranije verzije → preuzima se, jer poslovni
     *     dokument ostaje isti i njegov identitet je zauzet u `invoices`;
     *   - niko nije proknjižen → obično knjiženje, ako je kupac mapiran.
     */
    let invoiceId: string | null = winner.invoiceId;
    let posted = false;
    if (!invoiceId && inheritedInvoiceId) {
      await retargetInvoice(tx, inheritedInvoiceId, input.supersedingId, actor);
      invoiceId = inheritedInvoiceId;
      posted = true;
    } else if (!invoiceId && winner.externalPartnerCode) {
      const customerId = await resolveMappedCustomer(tx, {
        issuerCode: winner.issuerCode,
        externalPartnerCode: winner.externalPartnerCode,
      });
      if (customerId) {
        invoiceId = await postSourceDocument(tx, input.supersedingId, customerId, actor);
        posted = true;
      }
    }

    // 5. Pregled je zatvoren tek kada je knjiženje odlučeno.
    await tx
      .update(sourceDocuments)
      .set(stamp)
      .where(eq(sourceDocuments.id, input.supersedingId));

    await recordAudit(
      {
        actor,
        action: AUDIT_ACTIONS.pdfRevisionResolved,
        entityType: "Izvorni dokument",
        entityId: input.supersedingId,
        entityLabel: redactDocumentRef(winner),
        before: { zamenjen: input.supersededId },
        after: { vazi: input.supersedingId, proknjizeno: posted },
        reason,
      },
      tx,
    );

    return { invoiceId, posted };
  });
}

/** Jedan izvorni dokument, ili greška sa razumljivom porukom. */
async function loadDocument(tx: Tx, id: string) {
  const rows = await tx
    .select({
      id: sourceDocuments.id,
      fileHash: sourceDocuments.fileHash,
      issuerCode: sourceDocuments.issuerCode,
      businessDocumentNumber: sourceDocuments.businessDocumentNumber,
      businessDocumentType: sourceDocuments.businessDocumentType,
      externalPartnerCode: sourceDocuments.externalPartnerCode,
      validationStatus: sourceDocuments.validationStatus,
      invoiceId: sourceDocuments.invoiceId,
      /*
       * Metapodaci VERZIJE — potrebni pri izboru druge verzije.
       *
       * Bez njih bi `retargetInvoice` prepisao iznose a ostavio staru valutu i
       * poreklo, i nijedan izveštaj to ne bi prijavio kao grešku.
       */
      origin: sourceDocuments.origin,
      currency: sourceDocuments.currency,
      currencyProvenance: sourceDocuments.currencyProvenance,
      tradeDate: sourceDocuments.tradeDate,
      dateBasis: sourceDocuments.dateBasis,
      documentDate: sourceDocuments.documentDate,
    })
    .from(sourceDocuments)
    .where(eq(sourceDocuments.id, id))
    .limit(1);
  if (!rows[0]) throw new IngestError("Dokument ne postoji.", "not_found");
  return rows[0];
}

/**
 * Postojeća faktura prelazi na verziju koja važi.
 *
 * Faktura je JEDAN poslovni dokument — njen identitet (izdavalac, vrsta, broj,
 * godina) je jedinstven u bazi, pa druga faktura za isti dokument ne može ni
 * da nastane. Zato se ne pravi nova nego se postojeća prepisuje sadržajem
 * pobedničke verzije.
 *
 * Prepisuju se SAMO stavke i zbirovi, izvedeni podaci. Oba izvorna dokumenta i
 * sve njihove pročitane stavke ostaju netaknuti, pa se razlika između verzija
 * i posle ovoga može pročitati u celini.
 */
async function retargetInvoice(
  tx: Tx,
  invoiceId: string,
  sourceDocumentId: string,
  actor: IngestActor,
): Promise<void> {
  const doc = await loadDocument(tx, sourceDocumentId);
  const sign = signOf(postedKindOf(doc.businessDocumentType));
  const lines = await tx
    .select()
    .from(sourceDocumentLines)
    .where(eq(sourceDocumentLines.sourceDocumentId, sourceDocumentId))
    .orderBy(sourceDocumentLines.lineNumber);
  if (lines.length === 0) {
    throw new IngestError("Verzija bez stavki ne može preuzeti fakturu.", "no_lines");
  }

  await tx.delete(invoiceLines).where(eq(invoiceLines.invoiceId, invoiceId));
  for (const line of lines) {
    await tx.insert(invoiceLines).values({
      invoiceId,
      lineNumber: line.lineNumber,
      articleId: await ensureArticle(tx, line),
      articleCode: line.articleCode ?? "",
      description: line.description,
      quantity: String(sign * Number(line.quantity ?? 0)),
      unitPrice: String(line.unitPrice ?? 0),
      discountPercent: String(line.discountPercent ?? 0),
      taxPercent: String(line.taxPercent ?? 0),
      lineAmount: String(round2(sign * netOf(line))),
    });
  }

  await tx
    .update(invoices)
    .set({
      netAmount: String(round2(sign * lines.reduce((sum, l) => sum + netOf(l), 0))),
      taxAmount: String(round2(sign * lines.reduce((sum, l) => sum + Number(l.taxAmount ?? 0), 0))),
      totalAmount: String(round2(sign * lines.reduce((sum, l) => sum + Number(l.grossAmount ?? 0), 0))),

      /*
       * Poreklo i valuta prelaze ZAJEDNO sa iznosima.
       *
       * Ovo su metapodaci VERZIJE. Da se ovde ne prepišu, faktura bi posle
       * izbora druge verzije nosila iznose nove a valutu, datum prometa i
       * poreklo stare — i nijedan izveštaj to ne bi prijavio kao grešku.
       */
      origin: doc.origin,
      currency: doc.currency,
      currencyProvenance: doc.currencyProvenance,
      tradeDate: doc.tradeDate,
      dateBasis: doc.dateBasis,
      updatedAt: sql`now()`,
    })
    .where(eq(invoices.id, invoiceId));

  await tx
    .update(sourceDocuments)
    .set({ invoiceId, updatedAt: sql`now()` })
    .where(eq(sourceDocuments.id, sourceDocumentId));

  await recordAudit(
    {
      actor,
      action: AUDIT_ACTIONS.pdfPosted,
      entityType: "Izvorni dokument",
      entityId: sourceDocumentId,
      entityLabel: redactDocumentRef(doc),
      after: { invoiceId, stavki: lines.length, preuzeta: true },
      reason: "Faktura je prešla na verziju koja važi.",
    },
    tx,
  );

  // Original sada nosi stavke druge verzije — veza sa stornom se ocenjuje ponovo (docs/b2b/48).
  await reevaluateReversalsForInvoice(tx, invoiceId, actor);
}

/**
 * Zatvaranje ručnog pregleda bez promene stanja dokumenta.
 *
 * Koristi se kada je dokument pregledan i zaključeno je da ništa ne treba
 * menjati. Dokument u karantinu time NE postaje validan — pregled je zatvoren,
 * promet i dalje ne postoji.
 */
export async function closeManualReview(
  input: { sourceDocumentId: string; note: string },
  actor: IngestActor,
): Promise<void> {
  const note = input.note.trim();
  if (note.length < 3) {
    throw new IngestError("Zatvaranje pregleda traži napomenu.", "missing_reason");
  }

  const db = getDb();
  const rows = await db
    .select({ id: sourceDocuments.id, fileHash: sourceDocuments.fileHash })
    .from(sourceDocuments)
    .where(eq(sourceDocuments.id, input.sourceDocumentId))
    .limit(1);
  if (!rows[0]) throw new IngestError("Dokument ne postoji.", "not_found");

  await db.transaction(async (tx) => {
    await tx
      .update(sourceDocuments)
      .set({
        manualReview: "resolved",
        manualReviewNote: note,
        manualReviewBy: actor.id,
        manualReviewAt: new Date(),
        updatedAt: sql`now()`,
      })
      .where(eq(sourceDocuments.id, input.sourceDocumentId));

    await recordAudit(
      {
        actor,
        action: AUDIT_ACTIONS.pdfManualReviewResolved,
        entityType: "Izvorni dokument",
        entityId: input.sourceDocumentId,
        entityLabel: redactDocumentRef(rows[0]),
        reason: note,
      },
      tx,
    );
  });
}

/** Dokumenti koji čekaju ručni pregled. */
export async function listPendingReview() {
  const db = getDb();
  return db
    .select()
    .from(sourceDocuments)
    .where(eq(sourceDocuments.manualReview, "pending"))
    .limit(500);
}

/** Validni dokumenti koji još nisu proknjiženi jer kupac nije mapiran. */
export async function listAwaitingMapping() {
  const db = getDb();
  return db
    .select()
    .from(sourceDocuments)
    .where(
      and(
        eq(sourceDocuments.validationStatus, "valid"),
        isNull(sourceDocuments.invoiceId),
      ),
    )
    .limit(500);
}
