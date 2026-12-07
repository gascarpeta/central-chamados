using System.Globalization;
using Microsoft.Data.Sqlite;

using CentralChamados.Application;
using CentralChamados.Domain;

namespace CentralChamados.Infrastructure;

public sealed class TicketStore(string path) : ITicketStore
{
    private static readonly CompareInfo SearchCulture = CultureInfo.GetCultureInfo("pt-BR").CompareInfo;

    private readonly string connectionString = new SqliteConnectionStringBuilder
    {
        DataSource = Path.GetFullPath(path), ForeignKeys = true, DefaultTimeout = 5
    }.ToString();

    public async Task InitializeAsync(bool seed)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
        await using var db = await OpenAsync(default);
        await using var command = Cmd(db, null, """
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS tickets (
                id INTEGER PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL,
                level INTEGER NOT NULL CHECK(level BETWEEN 1 AND 3),
                priority TEXT NOT NULL CHECK(priority IN ('low','normal','high')),
                status TEXT NOT NULL CHECK(status IN ('open','active','done')),
                version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS tickets_queue ON tickets(level, status, id DESC);
            CREATE TABLE IF NOT EXISTS ticket_events (
                id INTEGER PRIMARY KEY, ticket_id INTEGER NOT NULL REFERENCES tickets(id),
                action TEXT NOT NULL, note TEXT, level INTEGER NOT NULL, status TEXT NOT NULL, at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS ticket_events_history ON ticket_events(ticket_id, id);
            """);
        await command.ExecuteNonQueryAsync();
        if (!seed) return;
        await using var count = Cmd(db, null, "SELECT count(*) FROM tickets");
        if ((long)(await count.ExecuteScalarAsync() ?? 0L) != 0) return;
        await CreateAsync(new("Acesso ao sistema de chamados", "Pessoa recém-contratada precisa acessar o portal.", 1, "normal"), default);
        await CreateAsync(new("Oscilação na rede do escritório", "Conexão cai intermitentemente nas estações do segundo andar.", 2, "high"), default);
        var sample = await CreateAsync(new("Revisar integração de relatórios", "O job de relatórios falhou na última execução.", 3, "low"), default);
        await TransitionAsync(sample.Id, new("start", sample.Version, null), default);
    }

    public async Task<TicketList> ListAsync(int? level, string? status, string? query, long? before, CancellationToken ct)
    {
        await using var db = await OpenAsync(ct);
        using var tx = db.BeginTransaction(deferred: true);
        long? number = long.TryParse(query?.TrimStart('#'), NumberStyles.None, CultureInfo.InvariantCulture, out var parsed)
            ? parsed : null;
        await using var counts = Cmd(db, tx, """
            SELECT status, count(*) FROM tickets
            WHERE ($level IS NULL OR level=$level)
              AND ($query IS NULL OR id=$number OR title_contains(title, $query))
            GROUP BY status
            """, ("$level", level), ("$query", query), ("$number", number));
        var totals = new Dictionary<string, long> { ["open"] = 0, ["active"] = 0, ["done"] = 0 };
        await using (var rows = await counts.ExecuteReaderAsync(ct))
            while (await rows.ReadAsync(ct)) totals[rows.GetString(0)] = rows.GetInt64(1);
        await using var cmd = Cmd(db, tx, """
            SELECT tickets.*, COALESCE(
                (SELECT at FROM ticket_events WHERE ticket_id=tickets.id ORDER BY id DESC LIMIT 1),
                created_at) AS status_since
            FROM tickets WHERE ($level IS NULL OR level=$level)
              AND ($status IS NULL OR status=$status) AND id < $before
              AND ($query IS NULL OR id=$number OR title_contains(title, $query))
            ORDER BY id DESC LIMIT 21
            """, ("$level", level), ("$status", status), ("$before", before ?? long.MaxValue),
            ("$query", query), ("$number", number));
        var items = new List<Ticket>();
        await using (var rows = await cmd.ExecuteReaderAsync(ct))
            while (await rows.ReadAsync(ct)) items.Add(Read(rows));
        return new(totals, items.Take(20), items.Count > 20 ? items[19].Id : null);
    }

    public async Task<TicketDetails?> GetAsync(long id, CancellationToken ct)
    {
        await using var db = await OpenAsync(ct);
        using var tx = db.BeginTransaction(deferred: true);
        var ticket = await FindAsync(db, tx, id, ct);
        if (ticket is null) return null;
        await using var cmd = Cmd(db, tx, "SELECT action,note,level,status,at FROM ticket_events WHERE ticket_id=$id ORDER BY id", ("$id", id));
        var history = new List<TicketEvent>();
        await using var rows = await cmd.ExecuteReaderAsync(ct);
        while (await rows.ReadAsync(ct))
            history.Add(new(rows.GetString(0), rows.IsDBNull(1) ? null : rows.GetString(1), rows.GetInt32(2), rows.GetString(3), rows.GetString(4)));
        return new(ticket, history);
    }

    public async Task<Ticket> CreateAsync(CreateTicket input, CancellationToken ct)
    {
        await using var db = await OpenAsync(ct);
        using var tx = db.BeginTransaction();
        var at = DateTimeOffset.UtcNow.ToString("O");
        await using var cmd = Cmd(db, tx, """
            INSERT INTO tickets(title,description,level,priority,status,created_at)
            VALUES($title,$description,$level,$priority,'open',$at) RETURNING id
            """, ("$title", input.Title), ("$description", input.Description), ("$level", input.Level),
            ("$priority", input.Priority), ("$at", at));
        var id = (long)(await cmd.ExecuteScalarAsync(ct))!;
        await RecordAsync(db, tx, id, "create", null, input.Level, "open", at, ct);
        tx.Commit();
        return new(id, input.Title!, input.Description!, input.Level, input.Priority!, "open", 1, at, at);
    }

    public async Task<TransitionResult> TransitionAsync(long id, Transition input, CancellationToken ct)
    {
        await using var db = await OpenAsync(ct);
        using var tx = db.BeginTransaction();
        var ticket = await FindAsync(db, tx, id, ct);
        if (ticket is null) return TransitionResult.Missing;
        if (ticket.Version != input.Version || TicketWorkflow.Next(ticket, input.Action) is not { } next)
            return TransitionResult.Conflict;

        await using var update = Cmd(db, tx, "UPDATE tickets SET level=$level,status=$status,version=version+1 WHERE id=$id",
            ("$level", next.Level), ("$status", next.Status), ("$id", id));
        await update.ExecuteNonQueryAsync(ct);
        await RecordAsync(db, tx, id, input.Action!, input.Note, next.Level, next.Status, DateTimeOffset.UtcNow.ToString("O"), ct);
        tx.Commit();
        return TransitionResult.Updated;
    }

    private async Task<SqliteConnection> OpenAsync(CancellationToken ct)
    {
        var db = new SqliteConnection(connectionString);
        try
        {
            await db.OpenAsync(ct);
            db.CreateFunction("title_contains", (string title, string? search) =>
                search is not null && SearchCulture.IndexOf(title, search, CompareOptions.IgnoreCase | CompareOptions.IgnoreNonSpace) >= 0,
                isDeterministic: true);
            return db;
        }
        catch { await db.DisposeAsync(); throw; }
    }

    private static async Task<Ticket?> FindAsync(SqliteConnection db, SqliteTransaction tx, long id, CancellationToken ct)
    {
        await using var cmd = Cmd(db, tx, """
            SELECT tickets.*, COALESCE(
                (SELECT at FROM ticket_events WHERE ticket_id=tickets.id ORDER BY id DESC LIMIT 1),
                created_at) AS status_since
            FROM tickets WHERE id=$id
            """, ("$id", id));
        await using var rows = await cmd.ExecuteReaderAsync(ct);
        return await rows.ReadAsync(ct) ? Read(rows) : null;
    }

    private static Ticket Read(SqliteDataReader row) => new(row.GetInt64(0), row.GetString(1),
        row.GetString(2), row.GetInt32(3), row.GetString(4), row.GetString(5), row.GetInt32(6), row.GetString(7), row.GetString(8));

    private static async Task RecordAsync(SqliteConnection db, SqliteTransaction tx, long id, string action,
        string? note, int level, string status, string at, CancellationToken ct)
    {
        await using var cmd = Cmd(db, tx, """
            INSERT INTO ticket_events(ticket_id,action,note,level,status,at)
            VALUES($id,$action,$note,$level,$status,$at)
            """, ("$id", id), ("$action", action), ("$note", note), ("$level", level), ("$status", status), ("$at", at));
        await cmd.ExecuteNonQueryAsync(ct);
    }

    private static SqliteCommand Cmd(SqliteConnection db, SqliteTransaction? tx, string sql,
        params (string Key, object? Value)[] values)
    {
        var cmd = db.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = sql;
        foreach (var (key, value) in values) cmd.Parameters.AddWithValue(key, value ?? DBNull.Value);
        return cmd;
    }
}
