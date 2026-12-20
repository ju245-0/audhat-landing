// One storage object for the whole app whose target can change (plain local storage <-> local storage with the upload queue) at login / logout.
export function createSwitchableStorage(getCurrent) {
  return {
    saveRecord: (record) => getCurrent().saveRecord(record),
    getRecords: (query) => getCurrent().getRecords(query),
    listRecords: (query) => getCurrent().listRecords(query),
    deleteRecord: (id) => getCurrent().deleteRecord(id),
  };
}
