import type { CategoryGroup } from "./review";

const ALIASES: Record<string, string> = {
  Home: "Housing", "Housing and utilities": "Housing", "Travel and retreats": "Travel",
  "Medical and wellness": "Medical", "Bills and subscriptions": "Subscriptions", "Bills & subscriptions": "Subscriptions",
  Services: "Professional services", "Shared spending": "Payment-app purchases",
  "Provider-classified income": "Other income", "Direct deposits": "Other income"
};
export const canonicalCategory = (value: string) => value.startsWith("Shared & other / ") ?
  `Other / ${value.split(" / ").slice(1).join(" / ")}` : Object.hasOwn(ALIASES, value) ? ALIASES[value] : value;

export const categoryLabel = (value: string) => {
  const name = canonicalCategory(value);
  return name === "Possible reimbursements" ? "Incoming payment · needs review" :
    name === "Unclassified" || name === "Unclassified purchases" ? "Needs a category" :
    name.includes(" / ") ? name.split(" / ").slice(1).join(" / ") : name;
};

export function searchCategories(groups: CategoryGroup[], query: string): CategoryGroup[] {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return groups.map(g => ({ ...g, categories: g.categories.filter(c =>
    words.every(word => `${g.name} ${c} ${categoryLabel(c)}`.toLocaleLowerCase().includes(word))) })).filter(g => g.categories.length);
}

export function newSubcategory(groups: CategoryGroup[], parent: string, name: string):
  { value: string; error?: string; existing?: boolean } {
  const clean = name.replace(/\s+/g, " ").trim();
  const group = groups.find(g => g.name === parent);
  const value = `${parent} / ${clean}`;
  if (!group) return { value, error: "Choose a group." };
  if (!clean || /[/\x00-\x1f\x7f]/.test(clean)) return { value, error: "Enter a name without slashes." };
  if (value.length > 60) return { value, error: `Use ${60 - parent.length - 3} characters or fewer.` };
  const existing = group.categories.find(c => categoryLabel(c).toLocaleLowerCase() === clean.toLocaleLowerCase());
  return existing ? { value: existing, existing: true } : { value };
}
