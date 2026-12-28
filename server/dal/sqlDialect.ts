/**
 * Canonical table registry and SQL dialect translator for PostgreSQL/Supabase isolation.
 *
 * Guarantees unique, schema-isolated and prefixed table/index names in PostgreSQL/Supabase
 * (e.g. `"bph_consultoria"."bph_users"`) so multiple projects sharing one Supabase database
 * can never collide or overwrite each other's tables.
 */

export const BPH_TABLES = [
  'users',
  'companies',
  'consulting_types',
  'departments',
  'indicator_categories',
  'strategic_objectives',
  'objective_relations',
  'indicators',
  'monthly_entries',
  'entry_history',
  'dashboards',
  'diagnostics',
  'mind_maps',
  'goals',
  'goal_history',
  'goal_monthly_progress',
  'action_plans',
  'meetings',
  'saved_reports',
  'templates',
  'audit_logs',
  'mind_map_versions',
  'simulation_scenarios',
  'company_initial_analyses',
  'gamification_squads',
  'gamification_members',
  'gamification_challenges',
  'gamification_events',
  'commercial_deals',
  'support_tickets',
  'schema_migrations',
  'meta_migration_logs',
  'client_dashboards',
  'access_requests',
  'admin_notifications',
  'company_responsibles',
  'ai_integrations',
  'ai_audit_logs',
  'ai_idempotency_keys',
  'ai_approval_requests',
  'ai_webhooks',
  'ai_webhook_deliveries',
] as const;

export type BphTableName = (typeof BPH_TABLES)[number];

const BPH_TABLE_SET = new Set<string>(BPH_TABLES);

const PG_IDENT_RE = /^[a-z_][a-z0-9_]*$/;
const PG_PREFIX_RE = /^([a-z_][a-z0-9_]*)?$/;

export interface PostgresIsolationConfig {
  schema: string;
  tablePrefix: string;
}

export interface TranslateSqlOptions extends PostgresIsolationConfig {
  autoReturningId?: boolean;
}

export function assertSafeIdentifier(value: string, label: string): string {
  const normalized = value.trim().toLowerCase();
  if (!PG_IDENT_RE.test(normalized)) {
    throw new Error(`${label} inválido para PostgreSQL: "${value}".`);
  }
  return normalized;
}

export function assertSafeTablePrefix(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!PG_PREFIX_RE.test(normalized)) {
    throw new Error(`Prefixo de tabela inválido para PostgreSQL: "${value}".`);
  }
  return normalized;
}

export function resolvePhysicalTableName(table: string, tablePrefix: string): string {
  const prefix = assertSafeTablePrefix(tablePrefix);
  const ident = assertSafeIdentifier(table, 'Nome de tabela');
  if (prefix && ident.startsWith(prefix)) {
    return ident;
  }
  return `${prefix}${ident}`;
}

export function resolvePhysicalIndexName(indexName: string, tablePrefix: string): string {
  const prefix = assertSafeTablePrefix(tablePrefix);
  const ident = assertSafeIdentifier(indexName, 'Nome de índice');
  if (prefix && ident.startsWith(prefix)) {
    return ident;
  }
  return `${prefix}${ident}`;
}

export function resolveQualifiedTableName(
  table: string,
  schema: string,
  tablePrefix: string
): string {
  const safeSchema = assertSafeIdentifier(schema, 'Schema');
  const physicalTable = resolvePhysicalTableName(table, tablePrefix);
  return `"${safeSchema}"."${physicalTable}"`;
}

interface SqlSegment {
  isLiteral: boolean;
  text: string;
}

/**
 * Splits SQL into literal ('...') and non-literal code segments so string contents
 * (JSON payloads, descriptions, notes) are never rewritten.
 */
function splitSqlLiterals(sql: string): SqlSegment[] {
  const segments: SqlSegment[] = [];
  let i = 0;
  let codeStart = 0;

  while (i < sql.length) {
    if (sql[i] === "'") {
      if (i > codeStart) {
        segments.push({ isLiteral: false, text: sql.slice(codeStart, i) });
      }
      const litStart = i;
      i++;
      while (i < sql.length) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      segments.push({ isLiteral: true, text: sql.slice(litStart, i) });
      codeStart = i;
    } else {
      i++;
    }
  }

  if (codeStart < sql.length) {
    segments.push({ isLiteral: false, text: sql.slice(codeStart) });
  }
  return segments;
}

/**
 * Translates SQLite-flavored SQL queries (with `?` placeholders, `datetime('now')`,
 * `INSERT OR IGNORE`, and canonical table names) into PostgreSQL queries targeting
 * the configured schema and uniquely prefixed tables.
 */
export function translateSqliteToPostgres(
  rawSql: string,
  options: TranslateSqlOptions
): string {
  const schema = assertSafeIdentifier(options.schema, 'Schema');
  const tablePrefix = assertSafeTablePrefix(options.tablePrefix);
  const autoReturningId = options.autoReturningId ?? false;

  // Step 1: Normalize SQLite date/datetime('now') expressions outside outer string literals.
  // Since 'now' itself is a literal, first split into segments and replace patterns across
  // adjacent [code: datetime(] [literal: 'now'] [code: )] triples safely.
  const segments = splitSqlLiterals(rawSql);
  const normalizedSegments: SqlSegment[] = [];

  for (let idx = 0; idx < segments.length; idx++) {
    const cur = segments[idx];
    const next = segments[idx + 1];
    const after = segments[idx + 2];

    if (
      cur &&
      !cur.isLiteral &&
      next?.isLiteral &&
      after &&
      !after.isLiteral &&
      next.text.toLowerCase() === "'now'"
    ) {
      const dtMatch = cur.text.match(/^(.*)\bdatetime\s*\(\s*$/is);
      if (dtMatch && /^\s*\)(.*)$/s.test(after.text)) {
        const afterMatch = after.text.match(/^\s*\)(.*)$/s)!;
        normalizedSegments.push({
          isLiteral: false,
          text: `${dtMatch[1]}(TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))`,
        });
        if (afterMatch[1]) {
          // Push remainder back so it gets processed normally
          segments[idx + 2] = { isLiteral: false, text: afterMatch[1] };
          idx += 1;
        } else {
          idx += 2;
        }
        continue;
      }

      const dMatch = cur.text.match(/^(.*)\bdate\s*\(\s*$/is);
      if (dMatch && /^\s*\)(.*)$/s.test(after.text)) {
        const afterMatch = after.text.match(/^\s*\)(.*)$/s)!;
        normalizedSegments.push({
          isLiteral: false,
          text: `${dMatch[1]}(TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD'))`,
        });
        if (afterMatch[1]) {
          segments[idx + 2] = { isLiteral: false, text: afterMatch[1] };
          idx += 1;
        } else {
          idx += 2;
        }
        continue;
      }
    }

    normalizedSegments.push(cur);
  }

  let paramIndex = 0;
  let hasInsertOrIgnore = false;
  let insertedTable: string | null = null;
  let hasReturningClause = false;

  const tableClauseRe =
    /\b(FROM|JOIN|UPDATE|INTO|REFERENCES|ALTER\s+TABLE|CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?)\s+([a-z_][a-z0-9_]*)\b/gi;
  const createIndexRe =
    /\b(CREATE\s+(?:UNIQUE\s+)?INDEX(?:\s+IF\s+NOT\s+EXISTS)?)\s+([a-z_][a-z0-9_]*)\s+ON\s+([a-z_][a-z0-9_]*)\b/gi;

  const rewrittenSegments = normalizedSegments.map((seg) => {
    if (seg.isLiteral) return seg;

    let code = seg.text;

    if (/\bINSERT\s+OR\s+IGNORE\s+INTO\b/i.test(code)) {
      hasInsertOrIgnore = true;
      code = code.replace(/\bINSERT\s+OR\s+IGNORE\s+INTO\b/gi, 'INSERT INTO');
    }

    if (/\bRETURNING\b/i.test(code)) {
      hasReturningClause = true;
    }

    // Rewrite CREATE [UNIQUE] INDEX ... ON <table>
    code = code.replace(createIndexRe, (_full, prefixClause: string, idxName: string, tbl: string) => {
      const physIdx = resolvePhysicalIndexName(idxName, tablePrefix);
      const qualifiedTbl = BPH_TABLE_SET.has(tbl.toLowerCase())
        ? resolveQualifiedTableName(tbl.toLowerCase(), schema, tablePrefix)
        : tbl;
      return `${prefixClause} "${physIdx}" ON ${qualifiedTbl}`;
    });

    // Rewrite table identifiers in SQL table clauses
    code = code.replace(tableClauseRe, (full, keyword: string, tbl: string) => {
      const lower = tbl.toLowerCase();
      if (!BPH_TABLE_SET.has(lower)) {
        return full;
      }
      if (/^INTO$/i.test(keyword.trim())) {
        insertedTable = lower;
      }
      const qualified = resolveQualifiedTableName(lower, schema, tablePrefix);
      return `${keyword} ${qualified}`;
    });

    // Rewrite unaliased table.column references (e.g. inside ON CONFLICT DO UPDATE SET ... ELSE monthly_entries.source)
    code = code.replace(
      /(^|[^."a-z0-9_])([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*|\*)\b/gi,
      (full, prefixChar: string, tbl: string, col: string) => {
        const lower = tbl.toLowerCase();
        if (!BPH_TABLE_SET.has(lower)) {
          return full;
        }
        return `${prefixChar}"${resolvePhysicalTableName(lower, tablePrefix)}".${col}`;
      }
    );

    // Rewrite DDL SQLite-specific types/autoincrement if present
    code = code.replace(
      /\bINTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b/gi,
      'INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY'
    );
    code = code.replace(/\bREAL\b/g, 'DOUBLE PRECISION');

    // Rewrite ? placeholders to $1, $2, ...
    code = code.replace(/\?/g, () => {
      paramIndex += 1;
      return `$${paramIndex}`;
    });

    return { isLiteral: false, text: code };
  });

  let translated = rewrittenSegments.map((s) => s.text).join('');

  const trimmedNoTrailingSemi = translated.replace(/;\s*$/, '');
  const hadSemi = /;\s*$/.test(translated);

  const additions: string[] = [];
  if (hasInsertOrIgnore && !/\bON\s+CONFLICT\b/i.test(trimmedNoTrailingSemi)) {
    additions.push('ON CONFLICT DO NOTHING');
  }

  const isInsertStatement = /^\s*INSERT\b/i.test(trimmedNoTrailingSemi);
  if (
    autoReturningId &&
    isInsertStatement &&
    !hasReturningClause &&
    insertedTable !== null &&
    insertedTable !== 'schema_migrations'
  ) {
    additions.push('RETURNING id');
  }

  if (additions.length > 0) {
    translated = `${trimmedNoTrailingSemi} ${additions.join(' ')}${hadSemi ? ';' : ''}`;
  }

  return translated;
}

