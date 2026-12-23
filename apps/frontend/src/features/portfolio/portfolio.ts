export interface PortfolioCompany {
  id: string | number;
  companyName?: string | null;
  parentCompanyId?: string | number | null;
  companyType?: string | null;
  customerId?: string | null;
  legalEntityName?: string | null;
  mailingAddress?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  email?: string | null;
  phoneNumber?: string | null;
  companyStatus?: string | null;
  isActive?: boolean | number | null;
}

export interface PortfolioMeter {
  id: string | number;
  companyId?: string | number | null;
  meter?: string | null;
  accountNumber?: string | null;
  serviceRefPod?: string | null;
  utility?: string | null;
  product?: string | null;
  type?: string | null;
  rate?: string | number | null;
  status?: string | null;
  isActive?: boolean | number | null;
  serviceAddress?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
}

export interface PortfolioNode<C extends PortfolioCompany, M extends PortfolioMeter> {
  company: C;
  meters: M[];
  children: Array<PortfolioNode<C, M>>;
}

const byName = (left: PortfolioCompany, right: PortfolioCompany) =>
  String(left.companyName ?? "").localeCompare(String(right.companyName ?? ""), undefined, { sensitivity: "base" });

const byMeter = (left: PortfolioMeter, right: PortfolioMeter) =>
  String(left.meter ?? left.accountNumber ?? "").localeCompare(String(right.meter ?? right.accountNumber ?? ""), undefined, { numeric: true, sensitivity: "base" });

/**
 * Companies as a tree (a company, then its subcompanies, and so on) with each
 * company's own meters. A company whose parent is not in the list (for example
 * outside a member's access) starts a branch of its own. Cycles are broken.
 */
export function buildPortfolio<C extends PortfolioCompany, M extends PortfolioMeter>(companies: C[], meters: M[]): Array<PortfolioNode<C, M>> {
  const nodes = new Map<string, PortfolioNode<C, M>>();
  for (const company of companies) nodes.set(String(company.id), { company, meters: [], children: [] });
  for (const meter of meters) nodes.get(String(meter.companyId))?.meters.push(meter);

  const roots: Array<PortfolioNode<C, M>> = [];
  for (const node of nodes.values()) {
    const parentId = node.company.parentCompanyId == null ? null : String(node.company.parentCompanyId);
    const parent = parentId && parentId !== String(node.company.id) ? nodes.get(parentId) : undefined;
    if (parent && !isAncestor(nodes, node, parent)) parent.children.push(node);
    else roots.push(node);
  }

  const sort = (list: Array<PortfolioNode<C, M>>) => {
    list.sort((left, right) => byName(left.company, right.company));
    for (const node of list) {
      node.meters.sort(byMeter);
      sort(node.children);
    }
  };
  sort(roots);
  return roots;
}

// True when `candidate` sits above `node` in the tree, i.e. attaching node under it would close a loop.
function isAncestor<C extends PortfolioCompany, M extends PortfolioMeter>(nodes: Map<string, PortfolioNode<C, M>>, node: PortfolioNode<C, M>, candidate: PortfolioNode<C, M>) {
  const seen = new Set<string>();
  let current: PortfolioNode<C, M> | undefined = candidate;
  while (current && !seen.has(String(current.company.id))) {
    if (current === node) return true;
    seen.add(String(current.company.id));
    current = current.company.parentCompanyId == null ? undefined : nodes.get(String(current.company.parentCompanyId));
  }
  return false;
}

export function portfolioTotals<C extends PortfolioCompany, M extends PortfolioMeter>(roots: Array<PortfolioNode<C, M>>) {
  let companies = 0;
  let subcompanies = 0;
  let meters = 0;
  const walk = (node: PortfolioNode<C, M>, depth: number) => {
    if (depth === 0) companies += 1; else subcompanies += 1;
    meters += node.meters.length;
    node.children.forEach((child) => walk(child, depth + 1));
  };
  roots.forEach((root) => walk(root, 0));
  return { companies, subcompanies, meters };
}
