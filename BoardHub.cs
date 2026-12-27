using Microsoft.AspNetCore.SignalR;

public class BoardHub(Store store) : Hub
{
    private static readonly SemaphoreSlim Gate = new(1, 1);

    private string BoardId => (string)Context.Items["board"]!;
    private string UserId => (string)Context.Items["user"]!;
    private Board Board => store.Boards[BoardId];
    private History History => store.HistoryOf(BoardId, UserId);

    public async Task<List<Board>> List()
    {
        await Gate.WaitAsync();
        try
        {
            var result = new List<Board>();
            foreach (var board in store.Boards.Values)
                result.Add(board with { Shapes = new(board.Shapes) });
            return result;
        }
        finally
        {
            Gate.Release();
        }
    }

    public async Task<string> Create(string name)
    {
        await Gate.WaitAsync();
        try
        {
            var id = Guid.NewGuid().ToString("N");
            store.Boards[id] = new Board(id, name, new());
            store.Save();
            return id;
        }
        finally
        {
            Gate.Release();
        }
    }

    public async Task<List<Shape>> Join(string boardId, string userId)
    {
        await Gate.WaitAsync();
        try
        {
            Context.Items["board"] = boardId;
            Context.Items["user"] = userId;
            await Groups.AddToGroupAsync(Context.ConnectionId, boardId);
            await SendHistory();
            return Board.Shapes.Values.ToList();
        }
        finally
        {
            Gate.Release();
        }
    }

    public async Task Change(Shape shape, string title, bool isNew)
    {
        await Gate.WaitAsync();
        try
        {
            var before = Board.Shapes.GetValueOrDefault(shape.Id);
            if (before == null && !isNew) return;

            var after = shape with
            {
                Order = before?.Order ?? DateTime.UtcNow.Ticks,
                Version = Guid.NewGuid().ToString("N")
            };
            await Apply(new Operation(title, shape.Id, before, after));
        }
        finally
        {
            Gate.Release();
        }
    }

    public async Task Delete(string id)
    {
        await Gate.WaitAsync();
        try
        {
            var before = Board.Shapes.GetValueOrDefault(id);
            if (before == null) return;
            await Apply(new Operation("Erase " + before.Type, id, before, null));
        }
        finally
        {
            Gate.Release();
        }
    }

    public async Task Undo()
    {
        await Gate.WaitAsync();
        try
        {
            while (History.Undo.TryPop(out var operation))
            {
                if (Board.Shapes.GetValueOrDefault(operation.ShapeId)?.Version != operation.After?.Version) continue;
                History.Redo.Push(operation);
                await Broadcast(operation.ShapeId, operation.Before);
                break;
            }
            await SendHistory();
        }
        finally
        {
            Gate.Release();
        }
    }

    public async Task Redo()
    {
        await Gate.WaitAsync();
        try
        {
            while (History.Redo.TryPop(out var operation))
            {
                if (Board.Shapes.GetValueOrDefault(operation.ShapeId)?.Version != operation.Before?.Version) continue;
                History.Undo.Push(operation);
                await Broadcast(operation.ShapeId, operation.After);
                break;
            }
            await SendHistory();
        }
        finally
        {
            Gate.Release();
        }
    }

    public Task Preview(Shape? shape, string nick) =>
        Clients.OthersInGroup(BoardId).SendAsync("Preview", Context.ConnectionId, shape, nick);

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        if (Context.Items.ContainsKey("board")) await Preview(null, "");
    }

    private async Task Apply(Operation operation)
    {
        History.Undo.Push(operation);
        History.Redo.Clear();
        await Broadcast(operation.ShapeId, operation.After);
        await SendHistory();
    }

    private Task Broadcast(string id, Shape? shape)
    {
        store.Put(Board, id, shape);
        return Clients.Group(BoardId).SendAsync("Set", id, shape);
    }

    private Task SendHistory()
    {
        History.Undo.TryPeek(out var undo);
        History.Redo.TryPeek(out var redo);
        return Clients.Caller.SendAsync("History", undo?.Title, redo?.Title);
    }
}
