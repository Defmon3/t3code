import { REPOSITORY_VIEWS as views, type RepositoryView } from "../rightPanelStore";

export function repositoryViewFromKey(view: RepositoryView, key: string): RepositoryView | null {
  const index = views.indexOf(view);
  if (key === "ArrowRight") return views[(index + 1) % views.length] ?? null;
  if (key === "ArrowLeft") return views[(index + views.length - 1) % views.length] ?? null;
  if (key === "Home") return views[0] ?? null;
  if (key === "End") return views.at(-1) ?? null;
  return null;
}
