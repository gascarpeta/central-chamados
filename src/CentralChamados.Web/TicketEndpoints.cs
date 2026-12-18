using CentralChamados.Application;

namespace CentralChamados.Web;

internal static class TicketEndpoints
{
    public static void MapTicketEndpoints(this WebApplication app)
    {
        var group = app.MapGroup("/api/tickets");
        group.MapGet("/", async (int? level, string? status, string? q, long? before, ITicketStore store, CancellationToken ct) =>
        {
            var query = string.IsNullOrWhiteSpace(q) ? null : q.Trim();
            if (level is < 1 or > 3 || before is <= 0 || query?.Length > 100 ||
                status is not (null or "open" or "active" or "done"))
                return Results.BadRequest(new { error = "Filtros inválidos." });
            return Results.Ok(await store.ListAsync(level, status, query, before, ct));
        });
        group.MapGet("/{id:long}", async (long id, ITicketStore store, CancellationToken ct) =>
            await store.GetAsync(id, ct) is { } ticket ? Results.Ok(ticket) : Results.NotFound(new { error = "Chamado não encontrado." }));
        group.MapPost("", async (CreateTicket input, ITicketStore store, CancellationToken ct) =>
        {
            var title = input.Title?.Trim() ?? "";
            var description = input.Description?.Trim() ?? "";
            if (title.Length is < 3 or > 100 || description.Length is < 5 or > 2000 ||
                input.Level is < 1 or > 3 || input.Priority is not ("low" or "normal" or "high"))
                return Results.BadRequest(new { error = "Informe título, descrição, nível e prioridade válidos." });
            var ticket = await store.CreateAsync(input with { Title = title, Description = description }, ct);
            return Results.Created($"/api/tickets/{ticket.Id}", ticket);
        });
        group.MapPost("/{id:long}/transitions", async (long id, Transition input, ITicketStore store, CancellationToken ct) =>
        {
            if (input.Action is not ("start" or "escalate" or "complete"))
                return Results.BadRequest(new { error = "Ação inválida." });
            if (input.Version < 1)
                return Results.BadRequest(new { error = "Versão do chamado inválida." });
            var note = input.Note?.Trim();
            if (note is { Length: > 500 } ||
                (input.Action is "escalate" or "complete" && string.IsNullOrWhiteSpace(note)))
                return Results.BadRequest(new { error = "Informe uma justificativa ou solução de até 500 caracteres." });
            var outcome = await store.TransitionAsync(id, input with { Note = note }, ct);
            return outcome switch
            {
                TransitionResult.Updated => Results.NoContent(),
                TransitionResult.Missing => Results.NotFound(new { error = "Chamado não encontrado." }),
                _ => Results.Conflict(new { error = "O chamado mudou ou a ação não é permitida neste estado. Atualize a ficha." })
            };
        });

    }
}
