export function canGenerateCustomElements(
  isAdmin: boolean,
  isAllowlisted: boolean,
  allowEveryone: boolean,
): boolean {
  return isAdmin || isAllowlisted || allowEveryone;
}
