namespace ReadingAudit.Deep.Namespace;

/// <summary><lang><zh-CN>读取接口。</zh-CN><en>Reading interface.</en></lang></summary>
public interface IReader { }

/// <summary><lang><zh-CN>基类说明。</zh-CN><en>Base description.</en></lang></summary>
public class Base
{
    /// <summary><lang><zh-CN>基本读取说明。</zh-CN><en>Basic read description.</en></lang></summary>
    public virtual string Read() => "public sample";
}

/// <inheritdoc/>
public sealed class Reader<T> : Base, IReader
{
    /// <inheritdoc/>
    public override string Read() => base.Read();
    /// <summary><lang><zh-CN>按页读取。</zh-CN><en>Reads a page.</en></lang></summary>
    /// <param name="page"><lang><zh-CN>页码。</zh-CN><en>Page number.</en></lang></param>
    /// <returns><lang><zh-CN>显示值。</zh-CN><en>Display value.</en></lang></returns>
    public string Read(int page) => page.ToString();
    /// <summary><lang><zh-CN>当前计数。</zh-CN><en>Current count.</en></lang></summary>
    public int Count => 1;
}

/// <inheritdoc/>
/// <summary><lang><zh-CN>本地阅读器。</zh-CN><en>Local reader.</en></lang></summary>
public sealed class LocalReader : Base { }
