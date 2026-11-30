import type { Material, MaterialFolder } from './model.ts';
import { compareNames } from './ordering.ts';

export interface MaterialBrowserRow {
  id: string;
  folder?: MaterialFolder;
  material?: Material;
  ancestors: MaterialFolder[];
  materialIDs: string[];
  expanded: boolean;
}
/** Keep filtered matches in their directory context, rooted at the current location.
 * A folder represents all matching descendants even when its children are folded. */
export function materialBrowserRows(input: {
  folders: MaterialFolder[];
  materials: Material[];
  rootID?: string;
  expanded: ReadonlySet<string>;
  filtered: boolean;
  query: string;
  allowFolderMatch: boolean;
}): MaterialBrowserRow[] {
  const folders = new Map<string | undefined, MaterialFolder[]>();
  const materials = new Map<string | undefined, Material[]>();
  for (const folder of input.folders) {
    const siblings = folders.get(folder.parentID) ?? [];
    siblings.push(folder);
    folders.set(folder.parentID, siblings);
  }
  for (const material of input.materials) {
    const siblings = materials.get(material.folderID) ?? [];
    siblings.push(material);
    materials.set(material.folderID, siblings);
  }
  const descendants = new Map<string, string[]>();
  const byID = new Map(input.folders.map((folder) => [folder.id, folder]));
  const matchingFolders = new Set<string>();
  const matchingFolderAncestors = new Set<string>();
  if (input.filtered && input.allowFolderMatch) {
    const query = input.query.trim().toLocaleLowerCase();
    for (const folder of input.folders) {
      if (!folder.name.toLocaleLowerCase().includes(query)) continue;
      matchingFolders.add(folder.id);
      const seen = new Set([folder.id]);
      let parentID = folder.parentID;
      while (parentID && !seen.has(parentID)) {
        seen.add(parentID);
        matchingFolderAncestors.add(parentID);
        parentID = byID.get(parentID)?.parentID;
      }
    }
  }
  for (const material of input.materials) {
    const seen = new Set<string>();
    let id = material.folderID;
    while (id && !seen.has(id)) {
      seen.add(id);
      const ids = descendants.get(id) ?? [];
      ids.push(material.id);
      descendants.set(id, ids);
      id = byID.get(id)?.parentID;
    }
  }
  const result: MaterialBrowserRow[] = [];
  const seen = new Set<string>(input.rootID ? [input.rootID] : []);
  function append(parentID: string | undefined, ancestors: MaterialFolder[]) {
    for (const folder of (folders.get(parentID) ?? []).sort(
      (a, b) => compareNames(a.name, b.name) || a.id.localeCompare(b.id),
    )) {
      if (seen.has(folder.id)) continue;
      seen.add(folder.id);
      const materialIDs = descendants.get(folder.id) ?? [];
      const nameMatches = matchingFolders.has(folder.id) || matchingFolderAncestors.has(folder.id);
      if (input.filtered && !materialIDs.length && !nameMatches) continue;
      const expanded =
        input.expanded.has(folder.id) ||
        (input.filtered && (materialIDs.length > 0 || matchingFolderAncestors.has(folder.id)));
      result.push({ id: folder.id, folder, ancestors, materialIDs, expanded });
      if (expanded) append(folder.id, [...ancestors, folder]);
    }
    for (const material of materials.get(parentID) ?? [])
      result.push({
        id: material.id,
        material,
        ancestors,
        materialIDs: [material.id],
        expanded: false,
      });
  }
  append(input.rootID, []);
  return result;
}
