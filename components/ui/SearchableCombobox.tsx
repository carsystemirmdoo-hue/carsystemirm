"use client";

import {
  type CSSProperties,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import styles from "./SearchableCombobox.module.css";
import { CloseIcon } from "@/components/ui/CloseIcon";

export type ComboboxOption = {
  disabled?: boolean;
  keywords?: string[];
  label: string;
  value: string;
};

type PanelPosition = {
  bottom?: number;
  left: number;
  maxHeight: number;
  top?: number;
  width: number;
};

type SearchableComboboxProps = {
  ariaLabel: string;
  className?: string;
  disabled?: boolean;
  emptyMessage: string;
  id?: string;
  onChange: (value: string) => void;
  options: ComboboxOption[];
  placeholder: string;
  searchPlaceholder?: string;
  /**
   * `false` za kratke liste (završnica, pakovanje): bez polja za pretragu,
   * fokus ide na samu listu, strelice/Enter/Escape/Home/End rade isto.
   */
  searchable?: boolean;
  sheetTitle?: string;
  value: string;
  /**
   * Pretraga van liste `options` (npr. svih ~4.700 naselja): za neprazan upit
   * prikazuje vraćene opcije umesto filtrirane liste. `null` znači da se
   * podaci još učitavaju. Bez upita lista ostaje `options`.
   */
  searchOptions?: (query: string) => ComboboxOption[] | null;
  /** Poruka dok `searchOptions` vraća null. */
  loadingMessage?: string;
  /** Poziva se pri svakom otvaranju (npr. da počne učitavanje podataka za pretragu). */
  onOpen?: () => void;
  /** Oznaka izabrane vrednosti koja nije u `options` (izabrana iz `searchOptions`). */
  valueLabel?: string;
};

const MOBILE_QUERY = "(max-width: 720px)";

function normalizeSearchValue(value: string) {
  return value
    .trim()
    .toLocaleLowerCase("sr-Latn")
    .replaceAll("đ", "dj")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function isVisible(element: HTMLElement) {
  const style = window.getComputedStyle(element);
  return style.display !== "none" && style.visibility !== "hidden";
}

export function SearchableCombobox({
  ariaLabel,
  className,
  disabled = false,
  emptyMessage,
  id,
  onChange,
  options,
  placeholder,
  searchPlaceholder = "Pretražite",
  searchable = true,
  sheetTitle = ariaLabel,
  value,
  searchOptions,
  loadingMessage = "Učitavanje…",
  onOpen,
  valueLabel,
}: SearchableComboboxProps) {
  const generatedId = useId().replaceAll(":", "");
  const triggerId = id ?? `combobox-${generatedId}`;
  const listboxId = `${triggerId}-listbox`;
  const statusId = `${triggerId}-status`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const activeFromPointerRef = useRef(false);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const [isMobile, setIsMobile] = useState(false);
  const [panelPosition, setPanelPosition] = useState<PanelPosition>({
    left: 12,
    maxHeight: 400,
    top: 12,
    width: 280,
  });

  const selectedOption = useMemo(
    () => options.find((option) => option.value === value),
    [options, value],
  );

  const externalOptions = useMemo(
    () => (searchOptions && normalizeSearchValue(query) ? searchOptions(query) : undefined),
    [query, searchOptions],
  );
  const isLoadingExternal = externalOptions === null;

  const filteredOptions = useMemo(() => {
    const normalizedQuery = normalizeSearchValue(query);
    if (!normalizedQuery) return options;
    if (externalOptions !== undefined) return externalOptions ?? [];

    return options.filter((option) =>
      normalizeSearchValue([option.label, ...(option.keywords ?? [])].join(" ")).includes(
        normalizedQuery,
      ),
    );
  }, [externalOptions, options, query]);

  // Id opcije: indeks u `options` (stabilan dok se kuca); opcije iz pretrage
  // van liste dobijaju id po mestu u rezultatu.
  const optionIndexByValue = useMemo(
    () => new Map(options.map((option, index) => [option.value, index])),
    [options],
  );
  const optionDomId = useCallback(
    (option: ComboboxOption, index: number) => {
      const originalIndex = optionIndexByValue.get(option.value);
      return originalIndex === undefined
        ? `${listboxId}-search-${index}`
        : `${listboxId}-option-${originalIndex}`;
    },
    [listboxId, optionIndexByValue],
  );

  const activeOption = filteredOptions[activeIndex];
  const activeOptionId = activeOption ? optionDomId(activeOption, activeIndex) : undefined;

  const updatePanelPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger || window.matchMedia(MOBILE_QUERY).matches) return;

    const rect = trigger.getBoundingClientRect();
    const viewportMargin = 12;
    const gap = 8;
    const availableBelow = window.innerHeight - rect.bottom - gap - viewportMargin;
    const availableAbove = rect.top - gap - viewportMargin;
    const placeAbove = availableBelow < 320 && availableAbove > availableBelow;
    const availableHeight = placeAbove ? availableAbove : availableBelow;
    const maxHeight = Math.max(180, Math.min(400, availableHeight));
    const width = Math.min(rect.width, window.innerWidth - viewportMargin * 2);
    const left = Math.min(
      Math.max(rect.left, viewportMargin),
      window.innerWidth - width - viewportMargin,
    );

    setPanelPosition(
      placeAbove
        ? {
            bottom: window.innerHeight - rect.top + gap,
            left,
            maxHeight,
            width,
          }
        : {
            left,
            maxHeight,
            top: rect.bottom + gap,
            width,
          },
    );
  }, []);

  const closeMenu = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    setQuery("");
    if (restoreFocus) {
      window.requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }));
    }
  }, []);

  const openMenu = useCallback(
    (preferredIndex?: number) => {
      if (disabled || options.length === 0) return;
      const selectedIndex = options.findIndex((option) => option.value === value);
      setQuery("");
      setActiveIndex(preferredIndex ?? Math.max(0, selectedIndex));
      lastPointerRef.current = null;
      activeFromPointerRef.current = false;
      setOpen(true);
      onOpen?.();
    },
    [disabled, onOpen, options, value],
  );

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const mediaQuery = window.matchMedia(MOBILE_QUERY);
    const update = () => setIsMobile(mediaQuery.matches);
    update();
    mediaQuery.addEventListener("change", update);
    return () => mediaQuery.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!open) return undefined;

    updatePanelPosition();
    const focusFrame = window.requestAnimationFrame(() => {
      (searchRef.current ?? listRef.current)?.focus({ preventScroll: true });
    });

    // Položaj se računa najviše jednom po kadru (2026-12-08): skrol šalje desetine
    // događaja u sekundi, a svaki je ranije merio stranu i ponovo crtao panel.
    let positionFrame = 0;
    function schedulePosition() {
      if (positionFrame) return;
      positionFrame = window.requestAnimationFrame(() => {
        positionFrame = 0;
        updatePanelPosition();
      });
    }

    function handleViewportChange(event?: Event) {
      // Skrol same liste opcija ne pomera panel.
      if (event?.type === "scroll" && event.target instanceof Node && panelRef.current?.contains(event.target)) {
        return;
      }
      const scrollContainer = triggerRef.current?.closest(
        "[data-combobox-scroll-container]",
      );

      if (
        event?.type === "scroll" &&
        !isMobile &&
        scrollContainer &&
        !(
          event.target instanceof Node &&
          panelRef.current?.contains(event.target)
        )
      ) {
        closeMenu(false);
        return;
      }

      schedulePosition();
    }

    function handleOutsidePointer(event: PointerEvent) {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      closeMenu(false);
    }

    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, { capture: true, passive: true });
    document.addEventListener("pointerdown", handleOutsidePointer);

    return () => {
      window.cancelAnimationFrame(focusFrame);
      if (positionFrame) window.cancelAnimationFrame(positionFrame);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
      document.removeEventListener("pointerdown", handleOutsidePointer);
    };
  }, [closeMenu, isMobile, open, updatePanelPosition]);

  useEffect(() => {
    if (!open || !isMobile) return undefined;

    const previousOverflow = document.body.style.overflow;
    const previousPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = "hidden";
    if (scrollbarWidth > 0) document.body.style.paddingRight = `${scrollbarWidth}px`;

    return () => {
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPaddingRight;
    };
  }, [isMobile, open]);

  useEffect(() => {
    if (!open) return;
    if (filteredOptions.length === 0) {
      setActiveIndex(0);
      return;
    }

    setActiveIndex((current) => Math.min(current, filteredOptions.length - 1));
  }, [filteredOptions, open]);

  /*
   * Lista se pomera do aktivne opcije samo kada je aktivnu opciju izabrala
   * tastatura ili otvaranje. Kod miša je opcija već pod kursorom, a Chrome
   * tokom animiranog skrola točkićem šalje mousemove: `scrollIntoView` bi
   * tada prekidao skrol, pa točkić „ne radi" (2026-10-30).
   */
  useEffect(() => {
    if (!open || !activeOptionId) return;
    if (activeFromPointerRef.current) {
      activeFromPointerRef.current = false;
      return;
    }
    document.getElementById(activeOptionId)?.scrollIntoView({ block: "nearest" });
  }, [activeOptionId, open]);

  function selectOption(option: ComboboxOption) {
    if (option.disabled) return;
    onChange(option.value);
    closeMenu(true);
  }

  function moveActive(delta: 1 | -1) {
    if (filteredOptions.length === 0) return;

    setActiveIndex((current) => {
      let next = current;
      for (let offset = 0; offset < filteredOptions.length; offset += 1) {
        next = (next + delta + filteredOptions.length) % filteredOptions.length;
        if (!filteredOptions[next]?.disabled) return next;
      }
      return current;
    });
  }

  function moveFocusAfterTrigger(backward: boolean) {
    const trigger = triggerRef.current;
    if (!trigger) return;

    const focusable = Array.from(
      document.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter(
      (element) =>
        isVisible(element) &&
        !panelRef.current?.contains(element) &&
        element.getAttribute("aria-hidden") !== "true",
    );
    const currentIndex = focusable.indexOf(trigger);
    const nextIndex = currentIndex + (backward ? -1 : 1);
    const nextElement = focusable[nextIndex];
    closeMenu(false);
    window.requestAnimationFrame(() => nextElement?.focus({ preventScroll: false }));
  }

  function handleTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const selectedIndex = options.findIndex((option) => option.value === value);
      const fallbackIndex = event.key === "ArrowDown" ? 0 : Math.max(0, options.length - 1);
      openMenu(selectedIndex >= 0 ? selectedIndex : fallbackIndex);
      return;
    }

    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (open) closeMenu(false);
      else openMenu();
      return;
    }

    if (event.key === "Escape" && open) {
      event.preventDefault();
      closeMenu(true);
    }
  }

  function handleSearchKeyDown(event: KeyboardEvent<HTMLElement>) {
    // U polju za pretragu Home/End pomeraju kursor u tekstu; Ctrl/⌘ + Home/End
    // tada skače na prvu/poslednju opciju (2026-12-08).
    const jumpKey = event.key === "Home" || event.key === "End";
    if (jumpKey && (!searchable || event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      setActiveIndex(event.key === "Home" ? 0 : Math.max(0, filteredOptions.length - 1));
      return;
    }
    if (event.key === "PageDown" || event.key === "PageUp") {
      event.preventDefault();
      const step = event.key === "PageDown" ? 10 : -10;
      setActiveIndex((current) =>
        Math.min(Math.max(0, current + step), Math.max(0, filteredOptions.length - 1)),
      );
      return;
    }
    if (!searchable && event.key === " " && activeOption) {
      event.preventDefault();
      selectOption(activeOption);
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveActive(1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      moveActive(-1);
      return;
    }
    if (event.key === "Enter" && activeOption) {
      event.preventDefault();
      selectOption(activeOption);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      moveFocusAfterTrigger(event.shiftKey);
    }
  }

  const panelStyle = {
    bottom: panelPosition.bottom,
    left: panelPosition.left,
    maxHeight: panelPosition.maxHeight,
    top: panelPosition.top,
    width: panelPosition.width,
  } satisfies CSSProperties;

  return (
    <div className={`${styles.root} ${className ?? ""}`} data-open={open || undefined}>
      <button
        aria-activedescendant={open ? activeOptionId : undefined}
        aria-controls={listboxId}
        aria-describedby={open && searchable ? statusId : undefined}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
        className={styles.trigger}
        disabled={disabled}
        id={triggerId}
        onClick={() => (open ? closeMenu(false) : openMenu())}
        onKeyDown={handleTriggerKeyDown}
        ref={triggerRef}
        role="combobox"
        type="button"
      >
        <span className={selectedOption || valueLabel ? styles.triggerValue : styles.triggerPlaceholder}>
          {selectedOption?.label ?? valueLabel ?? placeholder}
        </span>
        <svg aria-hidden="true" className={styles.chevron} viewBox="0 0 20 20">
          <path d="m5 7.5 5 5 5-5" />
        </svg>
      </button>

      {mounted && open
        ? createPortal(
            <div
              className={`${styles.layer} ${isMobile ? styles.layerMobile : ""}`}
              /* Sloj se crta u <body>, van stranice; nosi oznaku dizajn sistema
                 stranice sa koje je otvoren, da izgleda kao i njen okidač. */
              data-ds={triggerRef.current?.closest<HTMLElement>("[data-ds]")?.dataset.ds}
            >
              {isMobile ? (
                <div
                  aria-hidden="true"
                  className={styles.backdrop}
                  onPointerDown={() => closeMenu(true)}
                />
              ) : null}
              <div
                aria-label={sheetTitle}
                aria-modal={isMobile || undefined}
                className={styles.panel}
                ref={panelRef}
                role={isMobile ? "dialog" : undefined}
                style={panelStyle}
              >
                <div className={styles.sheetHeader}>
                  <strong>{sheetTitle}</strong>
                  <button
                    aria-label="Zatvorite izbor"
                    className={styles.closeButton}
                    onClick={() => closeMenu(true)}
                    type="button"
                  >
                    <span aria-hidden="true"><CloseIcon /></span>
                  </button>
                </div>
                {searchable ? (
                  <div className={styles.searchWrap}>
                    <svg aria-hidden="true" className={styles.searchIcon} viewBox="0 0 20 20">
                      <circle cx="8.75" cy="8.75" r="5.75" />
                      <path d="m13 13 4 4" />
                    </svg>
                    <input
                      aria-activedescendant={activeOptionId}
                      aria-autocomplete="list"
                      aria-controls={listboxId}
                      aria-describedby={statusId}
                      aria-expanded="true"
                      aria-label={searchPlaceholder}
                      autoComplete="off"
                      className={styles.searchInput}
                      onChange={(event) => {
                        setQuery(event.target.value);
                        setActiveIndex(0);
                      }}
                      onKeyDown={handleSearchKeyDown}
                      placeholder={searchPlaceholder}
                      ref={searchRef}
                      /* combobox (ne searchbox): fokus je ovde dok se bira opcija, pa
                         čitač ekrana mora znati da polje upravlja listom. */
                      role="combobox"
                      type="search"
                      value={query}
                    />
                    <span aria-live="polite" className={styles.srOnly} id={statusId}>
                      {isLoadingExternal
                        ? loadingMessage
                        : filteredOptions.length === 1
                          ? "1 rezultat"
                          : `${filteredOptions.length} rezultata`}
                    </span>
                  </div>
                ) : null}

                <div
                  aria-activedescendant={searchable ? undefined : activeOptionId}
                  aria-label={ariaLabel}
                  className={styles.list}
                  id={listboxId}
                  onKeyDown={searchable ? undefined : handleSearchKeyDown}
                  ref={listRef}
                  role="listbox"
                  tabIndex={searchable ? undefined : -1}
                >
                  {filteredOptions.length > 0 ? (
                    filteredOptions.map((option, index) => {
                      const isSelected = option.value === value;
                      return (
                        <button
                          aria-selected={isSelected}
                          className={styles.option}
                          data-active={index === activeIndex || undefined}
                          /* aria-disabled (ne disabled): opcija ostaje čitljiva čitaču ekrana;
                             selectOption i strelice je i dalje preskaču. */
                          aria-disabled={option.disabled || undefined}
                          id={optionDomId(option, index)}
                          key={option.value}
                          onClick={() => selectOption(option)}
                          onMouseDown={(event) => event.preventDefault()}
                          onMouseMove={(event) => {
                            // Chrome šalje mousemove i kada se sadržaj pomeri ispod mirnog
                            // kursora (skrol točkićem, otvaranje liste). To nije pokret miša.
                            const last = lastPointerRef.current;
                            lastPointerRef.current = { x: event.clientX, y: event.clientY };
                            if (!last || (last.x === event.clientX && last.y === event.clientY)) return;
                            if (index === activeIndex || option.disabled) return;
                            activeFromPointerRef.current = true;
                            setActiveIndex(index);
                          }}
                          role="option"
                          tabIndex={-1}
                          type="button"
                        >
                          {/* Izabrana opcija se vidi po crvenoj senci reda, bez kvačice (2026-10-30). */}
                          <span>{option.label}</span>
                        </button>
                      );
                    })
                  ) : (
                    <p className={styles.emptyState}>
                      {isLoadingExternal ? loadingMessage : emptyMessage}
                    </p>
                  )}
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
