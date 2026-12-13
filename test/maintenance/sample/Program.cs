using Microsoft.AspNetCore.Routing;
using System.Text.Json;

// <lang><zh-CN>在进程内读取路由表。无需启动主机或绑定端口。</zh-CN><en>Read endpoint data sources in-process without starting a host or binding a port.</en></lang>
var builder = WebApplication.CreateBuilder(args);
var app = builder.Build();
app.MapGet("/health", () => "ok");
var org = app.MapGroup("/api/{org}");
var books = org.MapGroup("books");
books.MapGet("/{id:int}", (string org, int id) => id);
app.MapGroup("").MapGroup("/audit").MapPost("", () => "logged");
var pending = app.MapGroup(ConfigurePrefix());
pending.MapGet("/read", () => "confirmed at runtime");
var source = (IEndpointRouteBuilder)app;
var routes = source.DataSources.SelectMany(item => item.Endpoints).OfType<RouteEndpoint>()
    .Select(endpoint => "/" + endpoint.RoutePattern.RawText!.TrimStart('/')).Order().ToArray();
Console.WriteLine(JsonSerializer.Serialize(routes));

/// <summary>仅用于运行时对照的前缀。 Prefix supplied for the runtime-only control.</summary>
static string ConfigurePrefix() => "/runtime-only";
