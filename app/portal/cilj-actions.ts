"use server";

import { revalidatePath } from "next/cache";
import { requireCapability } from "@/lib/authz/session";
import { GoalError, saveMonthlyGoal } from "@/lib/sales/owner-overview";

export type GoalActionResult = { ok: boolean; text: string } | null;

/** Mesečni cilj prometa na početnom ekranu (samo vlasnik). */
export async function saveGoalAction(_prev: GoalActionResult, form: FormData): Promise<GoalActionResult> {
  const user = await requireCapability("settings:manage", "/portal");
  try {
    await saveMonthlyGoal(user, String(form.get("cilj") ?? "").slice(0, 40));
    revalidatePath("/portal");
    return { ok: true, text: "Cilj je sačuvan." };
  } catch (error) {
    if (error instanceof GoalError) return { ok: false, text: error.message };
    throw error;
  }
}
