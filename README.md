# Android AST Call Graph Generator

CLI tạo JSON để AI đọc hiểu source Android Kotlin/Java. Tool hỗ trợ parse từng file, quét cả folder/project, và tạo related call graph bắt đầu từ một file hoặc một folder rồi đi tiếp sang các class/function liên quan trong project.

## Yêu cầu

- Node.js 18 trở lên.
- Không cần cài dependency ngoài vì tool đang dùng parser lightweight tự viết.

Chạy test:

```powershell
npm test
```

## Các Mode Chạy

| Mode | Mục đích | Command mẫu |
|---|---|---|
| Single file AST | Gen AST summary và call graph trong phạm vi một file | `node src/cli.js FragmentA.kt --pretty` |
| Single file output | Gen một file JSON cho một source file | `node src/cli.js FragmentA.kt --out output/FragmentA.ast.json --pretty` |
| Folder AST | Quét folder/project, tạo `.ast.json` cho mỗi file `.kt` / `.java` | `node src/cli.js "E:\My Application\MyApplication" --out output/MyApplication --pretty` |
| Related file | Từ một file entry, đi theo call graph sang class/function liên quan trong toàn project | `node src/cli.js FragmentA.kt --related-file --project "E:\My Application\MyApplication" --out output/FragmentA.related-callgraph.json --depth 4 --pretty` |
| Related folder | Tạo related call graph cho tất cả file trong một folder entry | `node src/cli.js "E:\My Application\MyApplication\app\src\main\java\com\example\myapplication" --project "E:\My Application\MyApplication" --out output/MyApplication-related --depth 4 --pretty` |

## Mode 1: Single File AST

Chạy trực tiếp và in JSON ra terminal:

```powershell
node src/cli.js examples/UserFragment.kt --pretty
```

Ghi ra file:

```powershell
node src/cli.js examples/UserFragment.kt --out output/user-fragment.ast.json --pretty
```

Output chính:

- `file`: path, tên file, ngôn ngữ, package.
- `imports`: danh sách import.
- `classes`: class/interface/object cùng methods và properties.
- `topLevelMethods`: function ngoài class.
- `topLevelProperties`: property ngoài class.
- `callGraph`: các cạnh `{ from, to, resolvedInFile, kind, line, column }`.
- `callbacks`: lambda/callback được khai báo bên trong method.

## Mode 2: Folder AST

Quét toàn bộ project/folder Android:

```powershell
node src/cli.js "E:\My Application\MyApplication" --out output/MyApplication --pretty
```

Folder mode sẽ bỏ qua các thư mục:

```text
.git
.gradle
.idea
.kotlin
.codegraph
build
node_modules
out
```

Output tạo ra:

- Một file `.ast.json` cho mỗi file `.kt` / `.java`.
- `manifest.ast-callgraph.json` tổng hợp số file, class, method, property, call, callback và đường dẫn output.

## Mode 3: Related File

Dùng khi bạn có một file ví dụ như `FragmentA.kt` và muốn graph đi tiếp sang các class liên quan như ViewModel, Adapter, Repository, Utils.

```powershell
node src/cli.js "E:\My Application\MyApplication\app\src\main\java\com\example\myapplication\CalendarFragment.kt" --related-file --project "E:\My Application\MyApplication" --out output/calendar-fragment.related-callgraph.json --depth 4 --pretty
```

Trong mode này:

- Tham số đầu là entry file.
- `--project` là root project dùng để index toàn bộ `.kt` / `.java`.
- `--depth` là độ sâu traverse call graph.
- Tool ưu tiên bắt đầu từ lifecycle methods như `onCreate`, `onCreateView`, `onViewCreated`. Nếu file không có lifecycle method, tool bắt đầu từ các method trong file.

Tool resolve tốt các dạng phổ biến:

```kotlin
setupViews()
viewModel.loadData()
adapter.submitList(items)
Repository.fetch()
DateUtils.formatDate(date)
```

Output chính:

- `nodes`: method/function được reach từ entry.
- `edges`: quan hệ gọi hàm đã resolve được.
- `reachedFiles`: các file liên quan.
- `reachedClasses`: các class liên quan.
- `unresolvedCalls`: call chưa resolve được.
- `summary`: số node, edge, file, class, unresolved call.

## Mode 4: Related Folder

Dùng khi muốn tạo related call graph cho tất cả file trong một folder, ví dụ toàn bộ package `myapplication`.

```powershell
node src/cli.js "E:\My Application\MyApplication\app\src\main\java\com\example\myapplication" --project "E:\My Application\MyApplication" --out output/MyApplication-related --depth 4 --pretty
```

Output tạo ra:

- Một file `.related-callgraph.json` cho mỗi file `.kt` / `.java` trong folder entry.
- `manifest.related-callgraph.json` tổng hợp toàn bộ graph đã tạo.

## Ví Dụ Với Project Android

Generate AST cho toàn project:

```powershell
node src/cli.js "E:\My Application\MyApplication" --out output/MyApplication --pretty
```

Generate related graph cho một Fragment:

```powershell
node src/cli.js "E:\My Application\MyApplication\app\src\main\java\com\example\myapplication\CalendarFragment.kt" --related-file --project "E:\My Application\MyApplication" --out output/CalendarFragment.related-file-callgraph.json --depth 4 --pretty
```

Generate related graph cho cả package:

```powershell
node src/cli.js "E:\My Application\MyApplication\app\src\main\java\com\example\myapplication" --project "E:\My Application\MyApplication" --out output/MyApplication-related --depth 4 --pretty
```

## Giới Hạn

Tool này là lightweight static analyzer, không phải compiler plugin. Nó parse theo cú pháp và tạo graph đủ tốt để AI hiểu một file hoặc package Android, nhưng chưa resolve chính xác mọi trường hợp.

Các trường hợp có thể chưa resolve đầy đủ:

- Overload method.
- Inheritance/dynamic dispatch.
- Dependency Injection binding.
- Reflection.
- Generated Navigation classes.
- Symbol từ Gradle classpath.
- Import alias/generic phức tạp.

Nếu cần compiler-grade cho Android Kotlin, hướng nâng cấp là dùng Android UAST hoặc Kotlin Analysis API. Nếu cần phân tích toàn repo với caller/callee chính xác hơn, có thể dùng CodeGraph MCP sau khi chạy `codegraph init`.
