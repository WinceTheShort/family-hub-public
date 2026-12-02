// Test data, used to check that the TypeScript rule and the database rule agree.

export const validUsernames = [
  'alice',
  'bob',
  'a',
  'kid_2',
  'a-b',
  'a'.repeat(32),
];

export const invalidUsernames = [
  '',
  'Alice',
  'alicE',
  'éva',
  '2may',
  '.hidden',
  '..',
  'a/b',
  'a\\b',
  'alice ',
  'alice\n',
  'alice\u0000/../x',
  'a'.repeat(33),
];
