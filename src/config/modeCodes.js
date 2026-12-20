// Mode codes and fixed user ids. ONE place for every code.
//
// NOTE: the codes are a convenience for the counselor, NOT security. They sit in plain text in the page the browser downloads,
// so anyone who opens the developer tools can read them. Do not protect anything with them.

export const TEST_MODE_CODE = '0000';
export const DEMO_MODE_CODE = '0001';
export const CHECK_MODE_CODE = '0002'; // [ASSUMPTION] the check-mode code is not decided yet; change it here

// userId stored in records for each non-regular mode. [ASSUMPTION] "CHECK" for check mode.
export const TEST_USER_ID = 'TEST';
export const DEMO_USER_ID = 'DEMO';
export const CHECK_USER_ID = 'CHECK';

// Designer mode and the counselor screens have no code any more (Phase B1): login and roles decide who may open them.
