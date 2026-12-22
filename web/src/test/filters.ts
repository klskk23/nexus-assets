import { screen } from "@testing-library/react"
import type { UserEvent } from "@testing-library/user-event"

import { t } from "@/i18n"
import { choose } from "./choose"

/**
 * Sets one of the asset list's filters the way a person does (033 decision
 * 256): through its chip if the filter is already on, otherwise "+ Filter",
 * the dimension, then the value in the picker that opens by itself.
 */
export async function filterBy(user: UserEvent, label: string, optionName: string | RegExp) {
  const chip = screen.queryByRole("combobox", { name: label })
  if (chip) return choose(user, chip, optionName)
  await user.click(await screen.findByRole("button", { name: t.assets.addFilterLabel }))
  await user.click(await screen.findByRole("option", { name: label }))
  await user.click(await screen.findByRole("option", { name: optionName }))
}
