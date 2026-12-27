using System.Text.Json;

public record Shape(string Id, string Type, string Color, int Size, List<double[]> Points, string? Text, long Order, string? Version);
public record Board(string Id, string Name, Dictionary<string, Shape> Shapes);
public record Operation(string Title, string ShapeId, Shape? Before, Shape? After);

public class History
{
    public Stack<Operation> Undo { get; } = new();
    public Stack<Operation> Redo { get; } = new();
}

public class Store
{
    private static readonly string FileName = Path.Combine(Environment.GetEnvironmentVariable("DATA_DIR") ?? ".", "boards.json");
    private readonly Dictionary<string, History> histories = new();

    public Dictionary<string, Board> Boards { get; } = File.Exists(FileName)
        ? JsonSerializer.Deserialize<Dictionary<string, Board>>(File.ReadAllText(FileName))!
        : new();

    public History HistoryOf(string boardId, string userId)
    {
        var key = boardId + ":" + userId;
        if (!histories.TryGetValue(key, out var history))
            histories[key] = history = new History();
        return history;
    }

    public void Put(Board board, string id, Shape? shape)
    {
        if (shape is null) board.Shapes.Remove(id);
        else board.Shapes[id] = shape;
        Save();
    }

    public void Save()
    {
        File.WriteAllText(FileName + ".tmp", JsonSerializer.Serialize(Boards));
        File.Move(FileName + ".tmp", FileName, true);
    }
}
