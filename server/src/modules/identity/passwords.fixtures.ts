// Password hashes made by `@node-rs/argon2` 2.2.2, through the app's own
// `hashPassword`, before Node's Argon2 replaced it. Accounts made back then have
// hashes like these, so they must go on working. The passwords are made up for
// these tests. Don't make the hashes again with the app's present code: that
// would prove nothing.

export const hashesFromBefore = [
  {
    what: 'a plain password',
    password: 'correct horse battery',
    hash: '$argon2id$v=19$m=19456,t=2,p=1$AglzSPZ+k3P+deOcsMOnAQ$6l2oisIRiC2r9K0LTGsIcT2TQOUciCgPWENRHDx28Og',
  },
  {
    what: 'the shortest allowed',
    password: 'x'.repeat(12),
    hash: '$argon2id$v=19$m=19456,t=2,p=1$IeIO2m1yc2cE6tywQryRLQ$3J5x9LlTBBisVsXIOMqucmRbJGL9wp9UYRzV+yniWKo',
  },
  {
    what: 'the longest allowed, of emoji',
    password: '🔑'.repeat(128),
    hash: '$argon2id$v=19$m=19456,t=2,p=1$siV2lA8gHgDi4BIbPqO6Rw$DQD3G6xm/cQc9RPKOtnDNuib1aRa8aFhjaCTMdgO8/I',
  },
  {
    what: 'accented letters',
    password: 'árvíztűrő tükörfúrógép',
    hash: '$argon2id$v=19$m=19456,t=2,p=1$0LUhSQsUoWiPYf2JBweQsQ$KU9acXQxMGmqF1mR91y/fEA+zs2lJ1V2WbV/A/KVdkg',
  },
  {
    what: 'spaces at both ends',
    password: '   twelve or more   ',
    hash: '$argon2id$v=19$m=19456,t=2,p=1$suS7pO6lE2eHF0/JNEVxfQ$m+8v/Je/qadX/B0JNkUc0EDUPCUj/MbmdyVd+IG7Wsw',
  },
  {
    what: 'quotes, dollars and backslashes',
    password: 'p"a\'s$s$argon2id\\word',
    hash: '$argon2id$v=19$m=19456,t=2,p=1$nRjFK51gubyhagcMDuxB2w$PEWhZvnU1mQ4Mx+/k5QtaD3+GA1ymE9/ajbgLgaud7o',
  },
  {
    what: 'a zero byte inside',
    password: 'abc\0defghijkl',
    hash: '$argon2id$v=19$m=19456,t=2,p=1$9r2jx4miriCLgnVdwlkEyg$lHZfFZ4jUf7GnVyu2g5D2zWdFxodSwbDXrCqujXdN44',
  },
  {
    what: 'half of a two-part character',
    password: 'abcdefghijk\ud800',
    hash: '$argon2id$v=19$m=19456,t=2,p=1$c4aQ7D3s2JJP8SffRM25GQ$nm1aUfuFKP6XkIYweC35N8LdQrRl/up8MTwX7Oib1W0',
  },
];
