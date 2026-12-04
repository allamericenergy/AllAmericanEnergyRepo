import { prisma } from "../db/prisma.js";

export interface CityLocationRow { stateCode: string; stateName: string; zipCode: string | null }

/** Every state (and its zip codes) that has a city with this name, from USCities / USStates / ZipCodes. */
export async function lookupCityLocation(city: string): Promise<CityLocationRow[]> {
  const name = city.replace(/\s+/g, " ").trim();
  if (!name) return [];
  return prisma.$queryRaw<CityLocationRow[]>`
    SELECT s.[StateCode] AS stateCode, s.[StateName] AS stateName, z.[ZipCode] AS zipCode
    FROM dbo.USCities c
    JOIN dbo.USStates s ON s.[StateId] = c.[StateId]
    LEFT JOIN dbo.ZipCodes z ON z.[CityId] = c.[CityId] AND z.[IsActive] = 1
    WHERE UPPER(LTRIM(RTRIM(c.[CityName]))) = UPPER(${name})
    ORDER BY z.[ZipCode]
  `;
}
