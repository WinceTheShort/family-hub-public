import { useMediaQuery } from '@mui/material';

/**
 * When the phone look is used: a window narrower than 700px, or a short touch
 * screen, which is a phone held sideways. Below that width, the side menu would
 * leave the table's names too little room.
 */
const PHONE_QUERY =
  '(max-width: 699.95px), (max-height: 500px) and (pointer: coarse)';

export function useIsPhone(): boolean {
  // `noSsr` makes the first drawing right already.
  return useMediaQuery(PHONE_QUERY, { noSsr: true });
}
