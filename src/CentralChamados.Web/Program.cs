using CentralChamados.Application;
using CentralChamados.Infrastructure;
using CentralChamados.Web;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddProblemDetails();
builder.Services.AddExceptionHandler<DatabaseBusyHandler>();
builder.Services.AddSingleton(new TicketStore(
    builder.Configuration["DatabasePath"] ?? Path.Combine(builder.Environment.ContentRootPath, "data", "tickets.db")));
builder.Services.AddSingleton<ITicketStore>(services => services.GetRequiredService<TicketStore>());
var app = builder.Build();
app.UseExceptionHandler();
app.UseDefaultFiles();
app.UseStaticFiles();
await app.Services.GetRequiredService<TicketStore>().InitializeAsync(builder.Configuration.GetValue<bool>("SeedDemo"));
app.MapGet("/health", () => Results.Ok());
app.MapTicketEndpoints();
app.Run();
