/** Directory segments below src/main/java (or the first "java" folder). */
function packageParts(file: string): string[] {
  let parts = file.split("/").slice(0, -1);
  // Rust crates keep code under src/, which says nothing about the module.
  if (file.endsWith(".rs")) parts = parts.filter((p) => p !== "src");
  const javaIdx = parts.indexOf("java");
  return javaIdx >= 0 ? parts.slice(javaIdx + 1) : parts;
}

/**
 * Builds a function that names the package module of a file. The shared
 * package prefix (for example org/springframework/samples/petclinic) is
 * removed, so the name is the first folder below it. Files directly in the
 * prefix folder take the prefix's last segment.
 */
export function makeModuleNamer(files: string[]): (file: string) => string {
  const all = files.map(packageParts);
  let prefix = all[0] ? [...all[0]] : [];
  for (const parts of all) {
    let i = 0;
    while (i < prefix.length && i < parts.length && prefix[i] === parts[i]) i++;
    prefix = prefix.slice(0, i);
  }
  return (file) => {
    const parts = packageParts(file);
    return parts[prefix.length] ?? prefix[prefix.length - 1] ?? "root";
  };
}

/** Fixed-depth fallback for a single file when no other files are known. */
export function moduleOf(file: string): string {
  let parts = packageParts(file);
  if (parts.length && /^(com|org|net|io|edu)$/.test(parts[0])) parts = parts.slice(2);
  return parts[0] ?? "root";
}
