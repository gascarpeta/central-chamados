using Microsoft.AspNetCore.Diagnostics;
using Microsoft.Data.Sqlite;

namespace CentralChamados.Web;

internal sealed class DatabaseBusyHandler : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(HttpContext context, Exception exception, CancellationToken ct)
    {
        if (exception is not SqliteException { SqliteErrorCode: 5 or 6 }) return false;
        context.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
        context.Response.Headers.RetryAfter = "2";
        await context.Response.WriteAsJsonAsync(new
        {
            error = "O banco está ocupado. Tente novamente em alguns segundos."
        }, ct);
        return true;
    }
}
