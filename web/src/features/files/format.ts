// How sizes and dates are written. Numbers and dates follow the device's own
// language and region settings.

const UNITS = ['B', 'kB', 'MB', 'GB', 'TB'];

/** As Windows Explorer counts: 1 kB is 1024 bytes. */
export function formatSize(bytes: number): string {
  let value = bytes;
  let unit = 0;
  // Moves up already where rounding would show "1024".
  while (value >= 1023.5 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  // One decimal for small values, such as 1.5 MB, but never for bytes.
  const maximumFractionDigits = unit > 0 && value < 9.95 ? 1 : 0;
  return `${value.toLocaleString(undefined, { maximumFractionDigits })} ${UNITS[unit]}`;
}

const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const dayAndTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export const formatDate = (iso: string) => day.format(new Date(iso));

export const formatDateTime = (iso: string) => dayAndTime.format(new Date(iso));
