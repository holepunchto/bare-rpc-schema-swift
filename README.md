# bare-rpc-schema-swift

Swift code generation for <https://github.com/holepunchto/bare-rpc-schema>. It turns a schema into a Swift source file with a type for each type of the schema and a class for each role, built on <https://github.com/holepunchto/bare-rpc-swift> and <https://github.com/holepunchto/compact-encoding-swift>.

```
npm i bare-rpc-schema-swift
```

## Usage

```js
const fs = require('fs')
const Schema = require('bare-rpc-schema')
const generate = require('bare-rpc-schema-swift')

const schema = new Schema({ roles: ['host', 'bundle'] })

schema.struct('point', [
  { name: 'x', type: 'int' },
  { name: 'y', type: 'int' }
])

schema.request('move', { server: 'bundle', request: 'point', response: 'point' })
schema.request('watch', { server: 'bundle', request: 'point', response: { stream: 'point' } })
schema.event('log', { server: 'host', data: 'string' })

const { source, dependencies } = generate(schema)

fs.writeFileSync('Sources/App/Schema.swift', source)
```

`generate(schema[, opts])` returns the Swift `source`, and the Swift packages it imports as `dependencies`, keyed by package identity. Each is `{ url, from, products }`: the URL of the package, the oldest version the source works with, and the products of the package that the target must depend on.

`opts.roles` lists the roles to declare a class for, and defaults to both roles of the schema. Leave out a role that the Swift side never plays, to free its names. A role named `bundle`, for one, gives a class `Bundle`, which hides `Foundation.Bundle` in its module. SwiftPM's accessor for the resources of a module refers to `Bundle`, so such a module cannot have resources.

The source needs Swift 5.10 or later, and macOS 13 or iOS 15 or later.

`generate.className(name)` returns the name that the source gives a role or type, such as `BlobsBlob` for the type `blobs/blob`. The handlers of the class of a role are of the type named `<className>Handlers`.

## Roles

Each role becomes a class that runs one side of a session over a `BareRPC.Transport`. It has a method for each command that the role sends, and takes handlers for each command that the role serves:

```swift
let host = Host(transport)

let moved = try await host.move(Point(x: 1, y: 2))

for try await point in try await host.watch(Point(x: 0, y: 0)) {
  print(point)
}
```

```swift
let bundle = Bundle(
  transport,
  handlers: BundleHandlers(
    move: { point, _ in Point(x: point.x + 1, y: point.y) },
    watch: { point, points, _ in
      try await points.write(point)
    }
  )
)
```

`init(_ transport, handlers:, maxFrameSize:, maxBufferedBytes:)` starts the session. The last two are passed on to `BareRPC.RPC`. The `rpc` property is that `BareRPC.RPC`, to close the session or wait for it to end.

`handle(_ handlers)` replaces the handlers of the commands of the role as a whole. A request whose handler is `nil` is rejected with the code `UNKNOWN_COMMAND`, and an event whose handler is `nil` is dropped. The handlers of namespaces are kept unless `handlers` has them, as described in [Namespaces](#namespaces).

A handler gets the data of the command, if any, and then the `BareRPC.IncomingRequest` or `BareRPC.IncomingEvent`. A handler of a request returns the data of the reply. An error thrown by a handler of a request rejects the request, with the description of the error as its message. An error thrown by a handler of an event fails the session.

## Commands

The method of a command and its handler take these forms, by what the command sends and gets back:

| Command          | Method takes      | Method returns      | Handler takes                            | Handler returns |
| ---------------- | ----------------- | ------------------- | ---------------------------------------- | --------------- |
| Request          | `data`, `timeout` | `R`                 | `T`                                      | `R`             |
| Streamed request | `produce`         | `R`                 | `IncomingValues<T>`                      | `R`             |
| Streamed reply   | `data`            | `IncomingValues<R>` | `T`, `OutgoingValues<R>`                 | Nothing         |
| Both streamed    | `produce`         | `IncomingValues<R>` | `IncomingValues<T>`, `OutgoingValues<R>` | Nothing         |
| Event            | `data`            | Nothing             | `T`                                      | Nothing         |

Handlers also get the `IncomingRequest` or `IncomingEvent` last. A command without data leaves out its parameter, and a request without a reply returns nothing. Every method and handler is `async throws`, except the method of an event without data, which cannot fail.

`IncomingValues<T>` is an `AsyncSequence` of the values of a stream from the peer. The peer sends the next values only as the sequence is read. Once the sequence and its iterators are dropped before its end, such as when a loop over it is left, the stream is stopped, and so is the `produce` closure of a method that streams both ways: its task is cancelled, and `write(_ value)` then throws.

`OutgoingValues<T>` writes the values of a stream to the peer with `write(_ value)`, which waits while the peer is not reading. A method that streams its request takes a `produce` closure, which writes the values and returns once done. The stream ends when the closure returns, and the peer gets the error if it throws. A handler that streams its reply ends the stream by returning. Once the reply of a streamed request has come, the `produce` closure is stopped in the same way, so the rest of its values are not sent.

Only requests that send and get plain data take a `timeout`, as `bare-rpc-swift` has none for streams.

## Namespaces

A namespace of the schema, such as `blobs` in `blobs/put`, becomes a property of the class of each role that sends or serves a command in it. Its value is a struct with a method for each command that the role sends in the namespace, its own `rpc` and `handle(_ handlers)`, and a property for each namespace within it:

```swift
let host = Host(transport)

let key = try await host.blobs.put(BlobsBlob(data: data))
let keys = try await host.blobs.index.list()
```

The handlers of a namespace are of the type named after the role and the namespace, such as `HostBlobsHandlers` for `blobs` and `HostBlobsIndexHandlers` for `blobs/index`. The handlers of a role or namespace have an optional property for the handlers of each namespace within it:

```swift
let host = Host(
  transport,
  handlers: HostHandlers(
    blobs: HostBlobsHandlers(
      changed: { key, _ in print("Changed \(key)") }
    )
  )
)
```

`handle(_ handlers)` of a role or namespace replaces the handlers of the commands of its own namespace as a whole, and those of each namespace within it that `handlers` has. It keeps the handlers of the namespaces that `handlers` leaves out as they are. A module can therefore be given `host.blobs` to handle its own commands without touching the others:

```swift
host.blobs.handle(HostBlobsHandlers(changed: { key, _ in print("Changed \(key)") }))
```

Types are not nested. Their namespaces become words of their names, so the type `blobs/blob` is `BlobsBlob`.

## Types

| Schema               | Swift                         |
| -------------------- | ----------------------------- |
| `bool`               | `Bool`                        |
| `uint`, `int`        | `UInt`, `Int`                 |
| `uint8` to `uint64`  | `UInt8` to `UInt64`           |
| `int8` to `int64`    | `Int8` to `Int64`             |
| `float32`, `float64` | `Float`, `Double`             |
| `string`             | `String`                      |
| `buffer`             | `Data`                        |
| `json`               | `String`                      |
| `{ array: T }`       | `[T]`                         |
| `{ record: T }`      | `[String: T]`                 |
| `{ optional: T }`    | `T?`                          |
| Struct               | `struct`                      |
| Enum                 | `enum` with `String` values   |
| Variant              | `enum` with associated values |
| Union                | `enum` with associated values |

Every generated type is `Sendable` and `Hashable`.

`uint` and `int` are 64 bits wide, as are `UInt` and `Int` on every platform the source supports. `json` is the JSON text, which the peer reads as a JSON value where its language has one.

A struct has a property and an initializer argument for each field, named as the field. Optional fields default to `nil`.

An enum has a case for each value, and the value as its raw value. A variant has a case for each branch, with the fields of the branch as labeled associated values, and drops its tag. Cases are named after the value of their enum value or branch: its letters and digits, in camelCase, such as `textPlain` for `text/plain` and `_1080p` for `1080p`.

A union has a case for each of its types. A named type gives the case its name, such as `point`, a primitive its name, such as `string` or `uint8`, and arrays and records the cases `array` and `record`.

Names that are Swift keywords are escaped with backticks. A type may contain itself through optionals, variants and unions, which Swift value types cannot do directly. Such enums are `indirect`, and such struct properties are held in a box by the `_Indirect` property wrapper.

## Errors

`generate()` throws a `SchemaError` from `bare-rpc-schema` when the schema cannot be expressed in Swift:

- `RESERVED_NAME`: A type or role is named `Any`, `Self`, `Type`, `Protocol`, `Swift`, `Foundation`, `BareRPC`, `CompactEncoding`, `IncomingValues` or `OutgoingValues` in Swift. Or a command or namespace is named `rpc` or `handle`, or a field is named `_`.
- `DUPLICATE_NAME`: Two types, roles or namespaces have the same name in Swift, such as a role `bundle` and a type `bundle-handlers`, or a type `blobs-blob` and a type `blob` in the namespace `blobs`. Or two values of an enum or branches of a variant have the same case name, such as `a-b` and `a_b`. Or a union holds an array or record and a type named `array` or `record`.
- `INVALID_NAME`: A value of an enum or branch of a variant has no letters or digits.

## Tests

The tests build a Swift package with the generated source and run it against the JavaScript generator of `bare-rpc-schema`, so they need Swift 5.10 or later. The first run fetches and builds the Swift dependencies.

## License

Apache-2.0
