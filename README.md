# Android AST Call Graph Generator

CLI nhỏ để tạo JSON cho AI đọc hiểu source Android Kotlin/Java. Output gồm package, imports, class, method, property, callback/lambda và call graph trong phạm vi một file.

## Chạy thử

```powershell
node src/cli.js examples/UserFragment.kt --pretty
```

Ghi ra file:

```powershell
node src/cli.js examples/UserFragment.kt --out output/user-fragment.ast.json --pretty
```

Quét cả project/folder Android:

```powershell
node src/cli.js "E:\My Application\MyApplication" --out output/MyApplication --pretty
```

Directory mode sẽ bỏ qua `.git`, `.gradle`, `.idea`, `.kotlin`, `.codegraph`, `build`, `node_modules`, `out` và tạo:

- Một file `.ast.json` cho mỗi file `.kt` / `.java`.
- `manifest.ast-callgraph.json` tổng hợp số file, class, method, call và đường dẫn output.

Tạo related call graph bắt đầu từ một Fragment và đi tiếp sang các class được gọi trong project:

```powershell
node src/cli.js "E:\My Application\MyApplication\app\src\main\java\com\example\myapplication\CalendarFragment.kt" --related-file --project "E:\My Application\MyApplication" --out output/calendar-fragment.related-callgraph.json --depth 4 --pretty
```

Related file mode sẽ index toàn project rồi bắt đầu từ lifecycle methods của file entry như `onCreate`, `onCreateView`, `onViewCreated`. Tool sẽ resolve tiếp các call phổ biến như:

- Method cùng class: `setupViews()`.
- Property có type: `viewModel.loadData()`.
- Property khởi tạo bằng constructor: `adapter.submitList()`.
- Object/class call: `Repository.fetch()`.

Tạo related call graph cho tất cả file trong một folder:

```powershell
node src/cli.js "E:\My Application\MyApplication\app\src\main\java\com\example\myapplication" --project "E:\My Application\MyApplication" --out output/related-myapplication --depth 4 --pretty
```

Folder-related mode tạo:

- Một file `.related-callgraph.json` cho mỗi file `.kt` / `.java` trong folder entry.
- `manifest.related-callgraph.json` tổng hợp toàn bộ graph đã tạo.

## Output chính

- `classes`: class/interface/object cùng method và property bên trong.
- `topLevelMethods`: function ngoài class nếu có.
- `callGraph`: danh sách cạnh `{ from, to, resolvedInFile, kind, line, column }`.
- `callbacks`: lambda/callback được khai báo bên trong method.
- `summary.limitations`: giới hạn của analyzer.

## Giới hạn

Tool này là lightweight static analyzer, không phải compiler plugin. Nó parse theo cú pháp và tạo graph đủ tốt để AI hiểu một file Fragment/ViewModel/Adapter, nhưng chưa resolve chính xác overload, generic, inheritance, import alias phức tạp hoặc symbol từ Gradle classpath.

Nếu cần compiler-grade cho Android Kotlin, hướng nâng cấp là thay parser hiện tại bằng Android UAST hoặc Kotlin Analysis API. Nếu cần phân tích toàn repo và quan hệ callers/callees sâu hơn, dùng CodeGraph MCP sau khi chạy `codegraph init`.
