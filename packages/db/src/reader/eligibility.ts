import { sql, type SQL, type SQLWrapper } from "drizzle-orm";
import {
  identityPredicateValues,
  type ClaimKind,
} from "../domain";
import { claimAdjudications } from "../schema";

/**
 * True when the latest adjudication still publishes a claim.
 *
 * Keep this expression shared. A row's publication_state records that it
 * passed its original publication transaction; later retractions and
 * supersessions live in claim_adjudications.
 */
export function activeClaimSql(
  claimKind: ClaimKind | SQL,
  claimId: unknown,
) {
  return sql`
    coalesce((
      select adjudication.action
      from ${claimAdjudications} adjudication
      where adjudication.claim_kind = ${claimKind}
        and adjudication.claim_id = ${claimId}
      order by adjudication.recorded_at desc, adjudication.id desc
      limit 1
    ), 'publish') = 'publish'
  `;
}

export function identityPredicateSql(column: SQLWrapper) {
  return sql`${column} in (${sql.join(
    identityPredicateValues.map((value) => sql`${value}`),
    sql`, `,
  )})`;
}
