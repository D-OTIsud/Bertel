export function localDraftKey(userId: string, objectId: string): string {
  return `object-editor-draft:${encodeURIComponent(userId)}:${encodeURIComponent(objectId)}`;
}
