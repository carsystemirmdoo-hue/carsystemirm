"use client";

import { useEffect, type Dispatch, type SetStateAction } from "react";
import { onlyVisible } from "./selection.mjs";

/**
 * Kada se prikaz promeni (filter, pretraga, brend), sa izbora se skida sve što više nije prikazano.
 * `visible` mora biti memorisan niz ključeva prikazanih redova.
 */
export function useVisibleSelection<T>(setSelected: Dispatch<SetStateAction<Set<T>>>, visible: readonly T[]) {
  useEffect(() => {
    setSelected((cur) => onlyVisible(cur, visible) as Set<T>);
  }, [setSelected, visible]);
}
