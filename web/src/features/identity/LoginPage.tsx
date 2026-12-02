/*
 * THE LOGIN PAGE: HOW IT LOOKS
 *
 * This file is yours to restyle. How logging in works is in useLoginForm.ts,
 * and moving between pages is handled by RequireAuth.tsx.
 *
 * SEEING YOUR CHANGES
 *   Run `npm run dev`, open http://localhost:5173/login and save this file: the
 *   page updates by itself. While you're logged in, that address sends you into
 *   the app, so log out first (or use a private window).
 *   To see an error message, enter a wrong password. This counts against the
 *   login limit (10 failures in 15 minutes); restarting the API resets it.
 *
 * WHERE TO CHANGE WHAT
 *   Text, or its language ........... TEXT and `errorMessage`, below
 *   Main sizes ...................... LOOK, below
 *   Layout of this page ............. the JSX in `LoginPage`
 *   Colors, fonts, corner rounding
 *   of the WHOLE app ................ app/theme.ts
 *
 * STYLING WITH `sx`
 *   MUI components take an `sx` prop: CSS written as a JavaScript object, with
 *   some shortcuts.
 *   - Property names are camelCase: `textAlign: 'center'`.
 *   - Spacing numbers count in steps of 8 pixels: `p: 2` is 16px of padding.
 *     `p` is padding and `m` is margin. Add `t`, `b`, `l`, `r`, `x` or `y` for
 *     one side or direction: `mt`, `px`.
 *   - Other plain numbers are usually pixels: `maxWidth: 360`. Two exceptions:
 *     `width: 1` means 100%, and `borderRadius: 2` means twice the theme's
 *     rounding.
 *   - Colors can be named from the theme: `color: 'text.secondary'`,
 *     `bgcolor: 'primary.main'`, `bgcolor: 'background.default'`. Prefer these
 *     to fixed colors like '#fff': they follow light and dark mode.
 *   - Values can depend on the window width: `p: { xs: 3, sm: 4 }` means 3 on
 *     phones, and 4 from 600px up. The steps are xs, sm, md, lg and xl.
 *   - For dark mode only, put a function in a list:
 *       sx={[
 *         { bgcolor: '#e8f0fe' },
 *         (theme) => theme.applyStyles('dark', { bgcolor: '#101828' }),
 *       ]}
 *
 * THE COMPONENTS USED HERE
 *   Box ........ a plain `<div>` that takes `sx`
 *   Paper ...... the card; `elevation` is the size of its shadow, from 0 to 24
 *   Stack ...... puts its children in a column; `spacing` is the gap
 *   Typography . text; `variant` is how it looks (h4, h5, body1, ...) and
 *                `component` is the HTML element used
 *   TextField .. `variant` can be 'outlined', 'filled' or 'standard'
 *   Button ..... `variant` can be 'contained', 'outlined' or 'text'
 *   Documentation: https://mui.com/material-ui/all-components/
 *
 * SOME THINGS TO TRY
 *   A logo above the title. Files in web/public/ are used by their name, so
 *   web/public/favicon.svg is '/favicon.svg':
 *       <Box
 *         component="img"
 *         src="/favicon.svg"
 *         alt=""
 *         sx={{ width: 64, height: 64, alignSelf: 'center' }}
 *       />
 *
 *   A background image: add these to the `sx` of the outer Box:
 *       backgroundImage: 'url(/login-background.jpg)',
 *       backgroundSize: 'cover',
 *       backgroundPosition: 'center',
 *   Anything in web/public/ can be seen WITHOUT logging in, and ends up in your
 *   Git repository. Think twice before putting a family photo there.
 *
 *   A see-through card over that image, in the `sx` of the Paper:
 *       bgcolor: 'rgba(255, 255, 255, 0.85)',
 *       backdropFilter: 'blur(8px)',
 *   (That color is for light mode. See "dark mode only" above.)
 *
 *   An icon inside the username field. Icons are listed at
 *   https://mui.com/material-ui/material-icons/ and imported one by one:
 *       import PersonIcon from '@mui/icons-material/Person';
 *   Then add `slotProps` AFTER the spread, keeping the ones already in it:
 *       <TextField
 *         {...form.usernameProps}
 *         slotProps={{
 *           ...form.usernameProps.slotProps,
 *           input: {
 *             startAdornment: (
 *               <InputAdornment position="start">
 *                 <PersonIcon />
 *               </InputAdornment>
 *             ),
 *           },
 *         }}
 *       />
 *
 * KEEP THESE, OR LOGGING IN BREAKS
 *   - The `form` with `onSubmit={form.submit}`. It makes the Enter key work.
 *   - `{...form.usernameProps}` and `{...form.passwordProps}` on the fields. If
 *     you give a field its own `slotProps`, merge them as shown above and in
 *     the password field.
 *   - A button with `type="submit"` inside the form, and its `loading` setting.
 *   - Somewhere to show `form.error`.
 */
import {
  Alert,
  Box,
  Button,
  IconButton,
  InputAdornment,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import VisibilityIcon from '@mui/icons-material/Visibility';
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff';
import { useLoginForm, type LoginError } from './useLoginForm';

// All the text on the page.
const TEXT = {
  title: 'Family Hub',
  username: 'Username',
  password: 'Password',
  showPassword: 'Show password',
  hidePassword: 'Hide password',
  submit: 'Log in',
};

// The messages for failed logins.
function errorMessage(error: LoginError): string {
  switch (error.kind) {
    case 'wrongCredentials':
      return 'Wrong username or password.';
    case 'tooMany': {
      const unit = error.minutes === 1 ? 'minute' : 'minutes';
      return `Too many failed logins. Try again in ${error.minutes} ${unit}.`;
    }
    case 'unreachable':
      return "Can't reach Family Hub. Try again.";
    case 'other':
      return `Login failed (error ${error.status}).`;
  }
}

// The main sizes of the page.
const LOOK = {
  /** The widest the card gets, in pixels. On phones it's narrower. */
  cardWidth: 360,
  /** The space inside the card's edge, in steps of 8px. */
  cardPadding: { xs: 3, sm: 4 },
  /** The space between the things in the card, in steps of 8px. */
  gap: 2,
  /** The size of the card's shadow, from 0 (none) to 24. */
  shadow: 3,
};

export default function LoginPage() {
  const form = useLoginForm();
  const toggleLabel = form.passwordShown
    ? TEXT.hidePassword
    : TEXT.showPassword;

  return (
    // The whole window, with the card in its middle. A page background goes
    // here. `100dvh` is the visible height, also with a phone's address bar.
    <Box
      component="main"
      sx={{
        minHeight: '100dvh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        p: 2,
      }}
    >
      {/* The card. */}
      <Paper
        elevation={LOOK.shadow}
        sx={{ width: 1, maxWidth: LOOK.cardWidth, p: LOOK.cardPadding }}
      >
        {/* `component="form"` makes this column an HTML form. */}
        <Stack component="form" onSubmit={form.submit} spacing={LOOK.gap}>
          <Typography variant="h5" component="h1" sx={{ textAlign: 'center' }}>
            {TEXT.title}
          </Typography>

          {/* Only shown after a failed login. Screen readers announce it. */}
          {form.error && (
            <Alert severity="error">{errorMessage(form.error)}</Alert>
          )}

          <TextField
            label={TEXT.username}
            // The cursor starts here.
            autoFocus
            {...form.usernameProps}
          />

          <TextField
            label={TEXT.password}
            {...form.passwordProps}
            slotProps={{
              ...form.passwordProps.slotProps,
              // The button at the end of the field.
              input: {
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton
                      aria-label={toggleLabel}
                      title={toggleLabel}
                      onClick={form.togglePasswordShown}
                      edge="end"
                    >
                      {form.passwordShown ? (
                        <VisibilityOffIcon />
                      ) : (
                        <VisibilityIcon />
                      )}
                    </IconButton>
                  </InputAdornment>
                ),
              },
            }}
          />

          <Button
            type="submit"
            variant="contained"
            size="large"
            // Shows a spinner and disables the button while logging in.
            loading={form.submitting}
          >
            {TEXT.submit}
          </Button>
        </Stack>
      </Paper>
    </Box>
  );
}
