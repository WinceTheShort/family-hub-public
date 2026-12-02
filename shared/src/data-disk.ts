import { Type, type Static } from 'typebox';

/** Whether the disk with the family's files is there. */
export const DataDiskStatus = Type.Object({
  available: Type.Boolean(),
});

export type DataDiskStatus = Static<typeof DataDiskStatus>;
