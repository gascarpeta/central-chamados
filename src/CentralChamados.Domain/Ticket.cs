namespace CentralChamados.Domain;

public record Ticket(long Id, string Title, string Description, int Level, string Priority,
    string Status, int Version, string CreatedAt, string StatusSince);
public record TicketEvent(string Action, string? Note, int Level, string Status, string At);
public static class TicketWorkflow
{
    public static (int Level, string Status)? Next(Ticket ticket, string? action) =>
        (ticket.Status, action) switch
        {
            ("open", "start") => (ticket.Level, "active"),
            ("active", "complete") => (ticket.Level, "done"),
            ("active", "escalate") when ticket.Level < 3 => (ticket.Level + 1, "open"),
            _ => null
        };
}
