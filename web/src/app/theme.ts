import { createTheme } from '@mui/material';

/*
 * The look of the WHOLE app, the login page included. To change only one page,
 * use the `sx` prop in that page's file instead.
 *
 * Some things to try, as further settings inside `createTheme({ ... })`:
 *
 *   Corner rounding, in pixels (the default is 4):
 *       shape: { borderRadius: 12 },
 *
 *   The font. Roboto is loaded in main.tsx. Another font has to be installed on
 *   every device, or loaded there too:
 *       typography: { fontFamily: 'Georgia, serif' },
 *
 *   Buttons in normal case (by default their text is in capitals):
 *       components: {
 *         MuiButton: { styleOverrides: { root: { textTransform: 'none' } } },
 *       },
 *
 * For colors, replace `colorSchemes` below, for example with:
 *       colorSchemes: {
 *         light: {
 *           palette: {
 *             primary: { main: '#2e7d32' },
 *             background: { default: '#f1f5f1' },
 *           },
 *         },
 *         dark: { palette: { primary: { main: '#81c784' } } },
 *       },
 * `primary` colors the header, the main buttons and the focused field.
 * `background.default` is behind the page, and `background.paper` is cards.
 *
 * All settings: https://mui.com/material-ui/customization/theming/
 */

// With both color schemes defined, MUI follows the device's light or dark mode.
export const theme = createTheme({
  colorSchemes: { light: true, dark: true },
});
