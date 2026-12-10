/**
 * What makes two category names "the same one": letter case, spaces, hyphens, apostrophes and a plural ending don't make a
 * new category ("Вечірка" = "Вечірки", "Майстер клас" = "Майстер-класи", "networking " = "Networking").
 */
export function categoryKey(name: string): string {
  return name
    .normalize("NFC")
    .toLocaleLowerCase("uk")
    .replace(/['’ʼ`´]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map(singular)
    .join("");
}

function singular(word: string): string {
  if (/^[a-z0-9]+$/.test(word)) return word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
  return word.length > 3 ? word.replace(/[аяиії]$/u, "") : word;
}
