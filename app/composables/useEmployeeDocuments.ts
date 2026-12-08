import type { EmployeeDocumentsDto } from '#shared/types/api'

/**
 * The documents of a person's personnel file (the folders the viewer may use, as the server decides), shared by key
 * between the box „Pflichtdokumente“ (the folder „Pflichtdokumente“) and the section „Personalakte“ (the other folders)
 * on the tab „Nachweise“: loaded once in the browser with `load()` when the tab is opened, and a change in either part
 * refreshes both.
 */
export function useEmployeeDocuments(employeeId: number) {
  const documents = useFetch<EmployeeDocumentsDto>(`/api/employees/${employeeId}/documents`, {
    key: `employee-documents-${employeeId}`, server: false, immediate: false,
  })
  /** Loads the list unless it is loaded or loading already (the other part may have started it). */
  const load = () => {
    if (documents.status.value === 'idle') void documents.execute()
  }
  return Object.assign(documents, { load })
}
