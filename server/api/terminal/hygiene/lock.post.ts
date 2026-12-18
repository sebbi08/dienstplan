/** Closes the tablet's „Hygieneplan“ (Schließen, Start, 2 minutes without a touch): the next person needs their PIN. */
export default defineServiceHandler(async (event) => {
  await requireTerminal(event)
  if (await hygieneSession(event)) await storeHygieneSession(event, false)
  return { ok: true }
})
