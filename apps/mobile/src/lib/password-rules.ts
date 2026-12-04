/**
 * The same rules the API checks (RegisterDto and friends), so the person is told what is wrong with the password
 * instead of a general "check your data". The website (apps/web/src/lib/password-rules.ts) has a copy; change both together.
 */
export function passwordProblem(password: string): string | null {
  if (password.length < 8) return "auth.password.tooShort";
  if (password.length > 128) return "auth.password.tooLong";
  if (!/\p{L}/u.test(password)) return "auth.password.needsLetter";
  if (!/\d/.test(password)) return "auth.password.needsDigit";
  return null;
}
