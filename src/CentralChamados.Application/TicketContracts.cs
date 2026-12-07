using CentralChamados.Domain;

namespace CentralChamados.Application;

public record CreateTicket(string? Title, string? Description, int Level, string? Priority);
public record Transition(string? Action, int Version, string? Note);
public enum TransitionResult { Updated, Missing, Conflict }

public record TicketList(IReadOnlyDictionary<string, long> Totals, IEnumerable<Ticket> Items, long? Next);
public record TicketDetails(Ticket Ticket, IReadOnlyList<TicketEvent> History);

public interface ITicketStore
{
    Task<TicketList> ListAsync(int? level, string? status, string? query, long? before, CancellationToken ct);
    Task<TicketDetails?> GetAsync(long id, CancellationToken ct);
    Task<Ticket> CreateAsync(CreateTicket input, CancellationToken ct);
    Task<TransitionResult> TransitionAsync(long id, Transition input, CancellationToken ct);
}
