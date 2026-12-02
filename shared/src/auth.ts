import { Type, type Static } from 'typebox';

export const LoginRequest = Type.Object({
  username: Type.String({ maxLength: 32 }),
  // Generous on purpose: this is checked before the password is normalized,
  // which can make it shorter. It only keeps requests small.
  password: Type.String({ maxLength: 1024 }),
});

export type LoginRequest = Static<typeof LoginRequest>;

export const CurrentUser = Type.Object({
  username: Type.String(),
});

export type CurrentUser = Static<typeof CurrentUser>;

export const ErrorResponse = Type.Object({
  message: Type.String(),
});

export type ErrorResponse = Static<typeof ErrorResponse>;
