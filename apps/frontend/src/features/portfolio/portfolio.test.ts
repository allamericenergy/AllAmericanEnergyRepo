import { describe, expect, it } from "vitest";
import { buildPortfolio, portfolioTotals } from "./portfolio";

describe("buildPortfolio", () => {
  const companies = [
    { id: 2, companyName: "Beta Sub", parentCompanyId: 1 },
    { id: 1, companyName: "Alpha" },
    { id: 3, companyName: "Orphan Sub", parentCompanyId: 99 },
    { id: 4, companyName: "Alpha Sub", parentCompanyId: 1 }
  ];
  const meters = [
    { id: 10, companyId: 1, meter: "M2" }, { id: 11, companyId: 1, meter: "M10" },
    { id: 12, companyId: 2, meter: "A1" }, { id: 13, companyId: 77, meter: "X" }
  ];

  it("nests subcompanies under their company and sorts names and meters", () => {
    const roots = buildPortfolio(companies, meters);
    expect(roots.map((node) => node.company.companyName)).toEqual(["Alpha", "Orphan Sub"]);
    expect(roots[0].children.map((node) => node.company.companyName)).toEqual(["Alpha Sub", "Beta Sub"]);
    expect(roots[0].meters.map((meter) => meter.meter)).toEqual(["M2", "M10"]);
    expect(roots[0].children[1].meters.map((meter) => meter.meter)).toEqual(["A1"]);
  });

  it("counts companies, subcompanies and meters (meters of unknown companies are left out)", () => {
    expect(portfolioTotals(buildPortfolio(companies, meters))).toEqual({ companies: 2, subcompanies: 2, meters: 3 });
  });

  it("breaks a parent loop instead of hiding the companies", () => {
    const loop = buildPortfolio([{ id: 1, companyName: "A", parentCompanyId: 2 }, { id: 2, companyName: "B", parentCompanyId: 1 }], []);
    expect(portfolioTotals(loop).companies + portfolioTotals(loop).subcompanies).toBe(2);
  });
});
