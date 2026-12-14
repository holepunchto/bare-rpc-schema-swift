const SchemaError = require('bare-rpc-schema/errors')

// Generated code qualifies every name it uses with its module, so no generated type may be named
// after one of these modules, or after the generic types that the generated code declares.
const reservedTypes = new Set([
  'Any',
  'BareRPC',
  'CompactEncoding',
  'Foundation',
  'IncomingValues',
  'OutgoingValues',
  'Protocol',
  'Self',
  'Swift',
  'Type'
])

const reservedMembers = new Set(['handle', 'rpc'])

const keywords = new Set([
  'Any',
  'Protocol',
  'Self',
  'Type',
  'as',
  'associatedtype',
  'await',
  'break',
  'case',
  'catch',
  'class',
  'continue',
  'default',
  'defer',
  'deinit',
  'do',
  'else',
  'enum',
  'extension',
  'fallthrough',
  'false',
  'fileprivate',
  'for',
  'func',
  'guard',
  'if',
  'import',
  'in',
  'init',
  'inout',
  'internal',
  'is',
  'let',
  'nil',
  'open',
  'operator',
  'precedencegroup',
  'private',
  'protocol',
  'public',
  'repeat',
  'rethrows',
  'return',
  'self',
  'static',
  'struct',
  'subscript',
  'super',
  'switch',
  'throw',
  'throws',
  'true',
  'try',
  'typealias',
  'var',
  'where',
  'while'
])

const primitives = {
  bool: ['Swift.Bool', 'Bool'],
  uint: ['Swift.UInt', 'UInt'],
  uint8: ['Swift.UInt8', 'UInt8'],
  uint16: ['Swift.UInt16', 'UInt16'],
  uint32: ['Swift.UInt32', 'UInt32'],
  uint64: ['Swift.UInt64', 'UInt64'],
  int: ['Swift.Int', 'Int'],
  int8: ['Swift.Int8', 'Int8'],
  int16: ['Swift.Int16', 'Int16'],
  int32: ['Swift.Int32', 'Int32'],
  int64: ['Swift.Int64', 'Int64'],
  float32: ['Swift.Float', 'Float32'],
  float64: ['Swift.Double', 'Float64'],
  string: ['Swift.String', 'UTF8'],
  buffer: ['Foundation.Data', 'Buffer'],
  json: ['Swift.String', 'UTF8']
}

const runtime = `\
public struct IncomingValues<Element>: Swift.AsyncSequence, Swift.Sendable {
  let stream: BareRPC.IncomingStream
  let decode: @Sendable (Foundation.Data) throws -> Element
  let finish: _Finish

  init(
    _ stream: BareRPC.IncomingStream,
    decode: @escaping @Sendable (Foundation.Data) throws -> Element,
    finish: (@Sendable () async -> Swift.Void)? = nil
  ) {
    self.stream = stream
    self.decode = decode
    self.finish = _Finish(stream, finish)
  }

  public func makeAsyncIterator() -> AsyncIterator {
    AsyncIterator(values: self, chunks: stream.makeAsyncIterator())
  }

  public struct AsyncIterator: Swift.AsyncIteratorProtocol {
    let values: IncomingValues
    var chunks: BareRPC.IncomingStream.AsyncIterator

    public mutating func next() async throws -> Element? {
      let chunk: Foundation.Data?

      do {
        chunk = try await chunks.next()
      } catch {
        await values.finish.run()
        throw error
      }

      guard let chunk else {
        await values.finish.run()
        return nil
      }

      do {
        return try values.decode(chunk)
      } catch {
        await values.stream.destroy()
        await values.finish.run()
        throw error
      }
    }
  }
}

// Runs once the values have been read to their end, or once the last copy of them is dropped
// before that, which also stops the stream.
final class _Finish: @unchecked Swift.Sendable {
  private let lock = Foundation.NSLock()
  private let stream: BareRPC.IncomingStream
  private var action: (@Sendable () async -> Swift.Void)?

  init(_ stream: BareRPC.IncomingStream, _ action: (@Sendable () async -> Swift.Void)?) {
    self.stream = stream
    self.action = action ?? {}
  }

  private func take() -> (@Sendable () async -> Swift.Void)? {
    lock.lock()
    defer { lock.unlock() }

    let action = self.action
    self.action = nil
    return action
  }

  func run() async {
    await take()?()
  }

  deinit {
    guard let action = take() else { return }

    let stream = self.stream

    Swift.Task {
      await stream.destroy()
      await action()
    }
  }
}

public struct OutgoingValues<Element>: Swift.Sendable {
  let stream: BareRPC.OutgoingStream
  let encode: @Sendable (Element) throws -> Foundation.Data

  public func write(_ value: Element) async throws {
    try await stream.write(encode(value))
  }
}

struct _InvalidValue: Swift.Error, Swift.CustomStringConvertible {
  let description: Swift.String
}

@propertyWrapper
public struct _Indirect<Value: Swift.Sendable & Swift.Hashable>: Swift.Sendable, Swift.Hashable {
  private final class Box: Swift.Sendable {
    let value: Value

    init(_ value: Value) {
      self.value = value
    }
  }

  private var box: Box

  public init(wrappedValue: Value) {
    box = Box(wrappedValue)
  }

  public var wrappedValue: Value {
    get { box.value }
    set { box = Box(newValue) }
  }

  public static func == (a: Self, b: Self) -> Swift.Bool {
    a.wrappedValue == b.wrappedValue
  }

  public func hash(into hasher: inout Swift.Hasher) {
    hasher.combine(wrappedValue)
  }
}

struct _Optional<C: CompactEncoding.Codec>: CompactEncoding.Codec {
  typealias Value = C.Value?

  let codec: C

  init(_ codec: C) {
    self.codec = codec
  }

  func preencode(_ state: inout CompactEncoding.State, _ value: Value) {
    state.end += 1
    if let value { codec.preencode(&state, value) }
  }

  func encode(_ state: inout CompactEncoding.State, _ value: Value) throws {
    if let value {
      try CompactEncoding.Primitive.UInt8().encode(&state, 1)
      try codec.encode(&state, value)
    } else {
      try CompactEncoding.Primitive.UInt8().encode(&state, 0)
    }
  }

  func decode(_ state: inout CompactEncoding.State) throws -> Value {
    switch try CompactEncoding.Primitive.UInt8().decode(&state) {
    case 0: nil
    case 1: try codec.decode(&state)
    default: throw _InvalidValue(description: "Invalid optional value")
    }
  }
}

protocol _Handlers: Swift.Sendable {
  func _route(_ router: BareRPC.CommandRouter)
}

// The router is rebuilt from the handlers on every change, as a command router cannot remove a
// handler, so that handlers left out of a later set stop answering.
final class _Router<Handlers: _Handlers>: BareRPC.Handler, @unchecked Swift.Sendable {
  private let lock = Foundation.NSLock()
  private var handlers: Handlers
  private var router = BareRPC.CommandRouter()

  init(_ handlers: Handlers) {
    self.handlers = handlers
  }

  private var current: BareRPC.CommandRouter {
    lock.withLock { router }
  }

  func update(_ change: (inout Handlers) -> Swift.Void) {
    lock.withLock {
      change(&handlers)

      let router = BareRPC.CommandRouter()
      handlers._route(router)
      self.router = router
    }
  }

  func handle(_ request: BareRPC.IncomingRequest) async throws {
    try await current.handle(request)
  }

  func handle(_ event: BareRPC.IncomingEvent) async throws {
    try await current.handle(event)
  }
}

func _decode<C: CompactEncoding.Codec>(_ codec: C, _ data: Foundation.Data?) throws -> C.Value {
  try CompactEncoding.decode(codec, data ?? Foundation.Data())
}

func _remote(_ error: Swift.Error) -> BareRPC.RPCRemoteError {
  error as? BareRPC.RPCRemoteError
    ?? BareRPC.RPCRemoteError(message: Swift.String(describing: error), code: "")
}

// Cancelling the task does not stop a producer that only writes, so stopping it also closes the
// stream, which fails its writes.
func _write<Element>(
  _ values: OutgoingValues<Element>,
  _ produce: @escaping @Sendable (OutgoingValues<Element>) async throws -> Swift.Void
) -> @Sendable () async -> Swift.Void {
  let writing = Swift.Task {
    do {
      try await produce(values)
      await values.stream.end()
    } catch {
      await values.stream.destroy(error: _remote(error))
    }
  }
  return {
    writing.cancel()
    await values.stream.destroy()
  }
}

func _reply(
  _ response: @Sendable () async throws -> Foundation.Data?,
  _ stop: @Sendable () async -> Swift.Void
) async throws -> Foundation.Data? {
  do {
    let reply = try await response()
    await stop()
    return reply
  } catch {
    await stop()
    throw error
  }
}

func _requestStream(_ request: BareRPC.IncomingRequest) async throws -> BareRPC.IncomingStream {
  guard let stream = try await request.createRequestStream() else {
    throw _InvalidValue(description: "Expected a streamed request")
  }
  return stream
}
`

module.exports = function generate(schema, opts = {}) {
  const json = schema.toJSON()
  const { roles = json.roles } = opts

  for (const role of roles) {
    if (!json.roles.includes(role)) throw new TypeError(`Unknown role '${role}' of the schema`)
  }

  const names = new Names(json, roles)

  const lines = ['// This file is generated by bare-rpc-schema-swift. Do not edit it.', '']

  lines.push('import BareRPC', 'import CompactEncoding', 'import Foundation', '')

  const indirect = indirections(json)

  for (const type of json.types) {
    lines.push(generateType(type, names, indirect), generateCodec(type, names))
  }

  for (const role of roles) {
    const tree = treeOf(json, role)

    lines.push(
      ...generateHandlers(tree, pascal(role), names, true),
      generateClass(tree, role, names),
      ...generateNamespaces(tree, role, [], names)
    )
  }

  lines.push(runtime)

  return {
    source: lines.join('\n'),
    dependencies: {
      'bare-rpc-swift': {
        url: 'https://github.com/holepunchto/bare-rpc-swift',
        from: '3.0.1',
        products: ['BareRPC']
      },
      'compact-encoding-swift': {
        url: 'https://github.com/holepunchto/compact-encoding-swift',
        from: '1.0.1',
        products: ['CompactEncoding']
      }
    }
  }
}

module.exports.className = function className(name) {
  return pascal(name)
}

const conformances = 'Swift.Sendable, Swift.Hashable'

function generateType(type, names, indirect) {
  const name = pascal(type.name)

  switch (type.kind) {
    case 'enum': {
      const cases = type.values.map(
        (value) => `  case ${names.caseOf(type, value)} = ${literal(value)}`
      )

      return `public enum ${name}: Swift.String, ${conformances}, Swift.CaseIterable {\n${cases.join('\n')}\n}\n`
    }

    case 'struct': {
      const properties = type.fields.map(
        (field) =>
          `  ${indirect.fields.has(field) ? '@_Indirect ' : ''}public var ${escape(field.name)}: ${typeOf(field.type)}`
      )

      const params = type.fields.map(
        (field, i) =>
          `${label(field.name)} _${i}: ${typeOf(field.type)}${field.type.kind === 'optional' ? ' = nil' : ''}`
      )

      const assignments = type.fields.map((field, i) => `    self.${escape(field.name)} = _${i}`)

      return `\
public struct ${name}: ${conformances} {
${properties.join('\n')}

  public init${paramList(params)} {
${assignments.join('\n')}
  }
}
`
    }

    case 'variant':
    case 'union': {
      const cases =
        type.kind === 'variant'
          ? type.branches.map((branch) => {
              const fields = branch.fields.map(
                (field) => `${label(field.name)}: ${typeOf(field.type)}`
              )

              return `  case ${names.caseOf(type, branch.value)}${fields.length ? `(${fields.join(', ')})` : ''}`
            })
          : type.types.map((ref) => `  case ${names.caseOf(type, ref)}(${typeOf(ref)})`)

      return `public ${indirect.enums.has(type.name) ? 'indirect ' : ''}enum ${name}: ${conformances} {\n${cases.join('\n')}\n}\n`
    }
  }
}

function generateCodec(type, names) {
  const name = pascal(type.name)
  const position = 'CompactEncoding.Primitive.UInt()'

  let preencode
  let encode
  let decode

  switch (type.kind) {
    case 'enum': {
      const positions = type.values.map((value, i) => `case .${names.caseOf(type, value)}: ${i}`)
      const values = type.values.map((value, i) => `case ${i}: .${names.caseOf(type, value)}`)

      preencode = `${position}.preencode(&state, Self.position(value))`
      encode = `try ${position}.encode(&state, Self.position(value))`
      decode = `\
switch try ${position}.decode(&state) {
${values.join('\n')}
default: throw _InvalidValue(description: "Invalid value of enum '${type.name}'")
}`

      return codec(
        name,
        preencode,
        encode,
        decode,
        `\
private static func position(_ value: ${name}) -> Swift.UInt {
  switch value {
${indent(positions.join('\n'), 2)}
  }
}`
      )
    }

    case 'struct': {
      const write = (method) =>
        writeFields(type.fields, method, (field) => `value.${escape(field.name)}`)
      const args = readFields(type.fields)

      preencode = write('preencode')
      encode = write('encode')
      decode = `${name}(\n${indent(args.join(',\n'), 2)}\n)`

      break
    }

    case 'variant':
    case 'union': {
      const branches =
        type.kind === 'variant'
          ? type.branches.map((branch) => ({
              name: names.caseOf(type, branch.value),
              fields: branch.fields
            }))
          : type.types.map((ref) => ({
              name: names.caseOf(type, ref),
              fields: [{ name: null, type: ref }]
            }))

      const write = (method) => {
        const cases = branches.map((branch, i) => {
          const bindings = branch.fields.map((field, j) => `_${j}`)
          const pattern = `case ${bindings.length ? 'let ' : ''}.${branch.name}${bindings.length ? `(${bindings.join(', ')})` : ''}:`
          const body = [
            `${method === 'encode' ? 'try ' : ''}${position}.${method}(&state, ${i})`,
            writeFields(branch.fields, method, (field, j) => `_${j}`)
          ].filter((line) => line !== '')

          return `${pattern}\n${indent(body.join('\n'), 2)}`
        })

        return `switch value {\n${cases.join('\n')}\n}`
      }

      const reads = branches.map((branch, i) => {
        if (branch.fields.length === 0) return `case ${i}: .${branch.name}`

        const args = readFields(branch.fields)

        return `case ${i}: .${branch.name}(\n${indent(args.join(',\n'), 2)}\n)`
      })

      const what = type.kind === 'variant' ? 'branch' : 'type'

      preencode = write('preencode')
      encode = write('encode')
      decode = `\
switch try ${position}.decode(&state) {
${reads.join('\n')}
case let i: throw _InvalidValue(description: "Invalid ${what} \\(i) of ${type.kind} '${type.name}'")
}`

      break
    }
  }

  return codec(name, preencode, encode, decode)
}

function codec(name, preencode, encode, decode, extra = null) {
  return `\
struct _${name}Codec: CompactEncoding.Codec {
  func preencode(_ state: inout CompactEncoding.State, _ value: ${name}) {
${indent(preencode, 4)}
  }

  func encode(_ state: inout CompactEncoding.State, _ value: ${name}) throws {
${indent(encode, 4)}
  }

  func decode(_ state: inout CompactEncoding.State) throws -> ${name} {
${indent(decode, 4)}
  }
${extra ? '\n' + indent(extra, 2) + '\n' : ''}}
`
}

function writeFields(fields, method, valueOf) {
  return fields
    .map(
      (field, i) =>
        `${method === 'encode' ? 'try ' : ''}${codecOf(field.type)}.${method}(&state, ${valueOf(field, i)})`
    )
    .join('\n')
}

// The types of a union are read as fields without names.
function readFields(fields) {
  return fields.map((field) => {
    const read = `try ${codecOf(field.type)}.decode(&state)`

    return field.name === null ? read : `${label(field.name)}: ${read}`
  })
}

function generateHandlers(tree, name, names, root = false) {
  const members = [
    ...tree.served.map((command) => ({
      name: lastPart(command.name),
      type: `(${handlerType(command)})?`
    })),
    ...[...tree.namespaces.keys()].map((namespace) => ({
      name: camel(namespace),
      type: `${name}${pascal(namespace)}Handlers?`
    }))
  ]

  const properties = members.map((member) => `  public var ${escape(member.name)}: ${member.type}`)

  const params = members.map((member, i) => `${label(member.name)} _${i}: ${member.type} = nil`)

  const assignments = members.map((member, i) => `    self.${escape(member.name)} = _${i}`)

  const replacements = [...tree.namespaces.keys()].map((namespace) => {
    const member = escape(camel(namespace))

    return `replaced.${member} = self.${member}.map { $0._replacing(current?.${member}) } ?? current?.${member}`
  })

  const replacing =
    replacements.length === 0
      ? 'self'
      : ['var replaced = self', ...replacements, 'return replaced'].join('\n')

  const routes = [
    ...tree.served.map((command) => generateRoute(command, names)),
    ...[...tree.namespaces.keys()].map(
      (namespace) => `self.${escape(camel(namespace))}?._route(router)\n`
    )
  ]

  const source = `\
public struct ${name}Handlers: Swift.Sendable {
${properties.map((line) => line + '\n').join('')}
  public init${paramList(params)} {
${assignments.map((line) => line + '\n').join('')}  }
}

extension ${name}Handlers${root ? ': _Handlers' : ''} {
  func _replacing(_ current: Self?) -> Self {
${indent(replacing, 4)}
  }

  func _route(_ router: BareRPC.CommandRouter) {
${routes.map((route) => indent(route, 4)).join('\n')}  }
}
`

  return [
    source,
    ...[...tree.namespaces].flatMap(([namespace, nested]) =>
      generateHandlers(nested, name + pascal(namespace), names)
    )
  ]
}

function handlerType(command) {
  if (command.kind === 'event') {
    const params = [...(command.data ? [typeOf(command.data)] : []), 'BareRPC.IncomingEvent']

    return `@Sendable (${params.join(', ')}) async throws -> Swift.Void`
  }

  const { request, response } = command
  const params = []

  if (request !== null) {
    const type = typeOf(request.type)

    params.push(request.stream ? `IncomingValues<${type}>` : type)
  }

  if (response?.stream) params.push(`OutgoingValues<${typeOf(response.type)}>`)

  params.push('BareRPC.IncomingRequest')

  const result = response === null || response.stream ? 'Swift.Void' : typeOf(response.type)

  return `@Sendable (${params.join(', ')}) async throws -> ${result}`
}

function generateClass(tree, role, names) {
  const name = pascal(role)

  const { properties, assignments } = namespaceMembers(tree, name)

  return `\
public final class ${name}: Swift.Sendable {
  public let rpc: BareRPC.RPC
${properties.join('')}
  private let _router: _Router<${name}Handlers>

  public init(
    _ transport: some BareRPC.Transport,
    handlers: ${name}Handlers? = nil,
    maxFrameSize: Swift.Int = BareRPC.RPC.defaultMaxFrameSize,
    maxBufferedBytes: Swift.Int = BareRPC.RPC.defaultMaxBufferedBytes
  ) {
    let router = _Router(${name}Handlers())

    _router = router
    rpc = BareRPC.RPC(
      transport, handler: router, maxFrameSize: maxFrameSize, maxBufferedBytes: maxBufferedBytes)
${assignments.join('')}
    if let handlers { handle(handlers) }
  }

  public func handle(_ handlers: ${name}Handlers) {
    _router.update { $0 = handlers._replacing($0) }
  }
${methodsOf(tree, names)}}
`
}

function generateNamespaces(tree, role, path, names) {
  const root = pascal(role)

  return [...tree.namespaces].flatMap(([namespace, nested]) => {
    const inner = [...path, namespace]
    const name = namespaceName(role, inner)

    const { properties, assignments } = namespaceMembers(nested, name)

    // The handlers of the namespace are replaced within those of the role, creating the handlers of
    // the namespaces around it where there are none yet.
    const members = inner.map((part) => escape(camel(part)))
    const types = inner.map((_, i) => namespaceName(role, inner.slice(0, i + 1)) + 'Handlers')
    const last = inner.length - 1

    const update = [
      ...members
        .slice(0, last)
        .map((member, i) => `var _${i + 1} = _${i}.${member} ?? ${types[i]}()`),
      `_${last}.${members[last]} = handlers._replacing(_${last}.${members[last]})`,
      ...members
        .slice(0, last)
        .map((member, i) => `_${i}.${member} = _${i + 1}`)
        .reverse()
    ]

    const source = `\
public struct ${name}: Swift.Sendable {
  public let rpc: BareRPC.RPC
${properties.join('')}
  private let _router: _Router<${root}Handlers>

  init(_ rpc: BareRPC.RPC, _ router: _Router<${root}Handlers>) {
    self.rpc = rpc
    self._router = router
${assignments.join('')}  }

  public func handle(_ handlers: ${name}Handlers) {
    _router.update { _0 in
${indent(update.join('\n'), 6)}
    }
  }
${methodsOf(nested, names)}}
`

    return [source, ...generateNamespaces(nested, role, inner, names)]
  })
}

function namespaceMembers(tree, name) {
  const namespaces = [...tree.namespaces.keys()]

  return {
    properties: namespaces.map(
      (namespace) => `  public let ${escape(camel(namespace))}: ${name}${pascal(namespace)}\n`
    ),
    assignments: namespaces.map(
      (namespace) =>
        `    self.${escape(camel(namespace))} = ${name}${pascal(namespace)}(rpc, router)\n`
    )
  }
}

function namespaceName(role, path) {
  return pascal(role) + path.map(pascal).join('')
}

function methodsOf(tree, names) {
  return tree.sent.map((command) => '\n' + indent(generateMethod(command, names), 2)).join('')
}

// The commands that a role serves and sends, grouped by their namespaces.
function treeOf(json, role) {
  const root = { served: [], sent: [], namespaces: new Map() }

  for (const command of json.commands) {
    if (command.server !== role && command.client !== role) continue

    let tree = root

    for (const namespace of command.name.split('/').slice(0, -1)) {
      if (!tree.namespaces.has(namespace)) {
        tree.namespaces.set(namespace, { served: [], sent: [], namespaces: new Map() })
      }

      tree = tree.namespaces.get(namespace)
    }

    tree[command.server === role ? 'served' : 'sent'].push(command)
  }

  return root
}

function paramList(params) {
  return params.length === 0 ? '()' : `(\n${params.map((param) => '    ' + param).join(',\n')}\n  )`
}

function encoder(ref) {
  return `{ try CompactEncoding.encode(${codecOf(ref)}, $0) }`
}

function decoder(ref) {
  return `{ try CompactEncoding.decode(${codecOf(ref)}, $0) }`
}

function generateRoute(command, names) {
  const member = names.memberOf(command)

  if (command.kind === 'event') {
    const args = command.data ? `_decode(${codecOf(command.data)}, event.data), event` : 'event'

    return `\
if let handler = self.${member} {
  router.on(event: ${command.id}) { event in
    try await handler(${args})
  }
}
`
  }

  const { request, response } = command
  const lines = []
  const args = []

  if (request !== null) {
    if (request.stream) {
      lines.push(
        `let values = IncomingValues(try await _requestStream(request), decode: ${decoder(request.type)})`
      )
      args.push('values')
    } else {
      lines.push(`let data = try _decode(${codecOf(request.type)}, request.data)`)
      args.push('data')
    }
  }

  if (response?.stream) {
    lines.push('let stream = try await request.createResponseStream()')
    args.push(`OutgoingValues(stream: stream, encode: ${encoder(response.type)})`)
  }

  args.push('request')

  const call = `try await handler(${args.join(', ')})`

  if (response === null) {
    lines.push(call, 'return nil')
  } else if (response.stream) {
    lines.push(call, 'await stream.end()', 'return nil')
  } else {
    lines.push(
      `let result = ${call}`,
      `return try CompactEncoding.encode(${codecOf(response.type)}, result)`
    )
  }

  return `\
if let handler = self.${member} {
  router.on(request: ${command.id}) { request in
${indent(lines.join('\n'), 4)}
  }
}
`
}

function generateMethod(command, names) {
  const member = names.memberOf(command)

  if (command.kind === 'event') {
    if (command.data === null) {
      return `public func ${member}() async {\n  await rpc.event(${command.id})\n}\n`
    }

    return `\
public func ${member}(_ data: ${typeOf(command.data)}) async throws {
  try await rpc.event(${command.id}, data: CompactEncoding.encode(${codecOf(command.data)}, data))
}
`
  }

  const { request, response } = command
  const params = []
  const lines = []

  if (request?.stream) {
    params.push(
      `_ produce: @escaping @Sendable (OutgoingValues<${typeOf(request.type)}>) async throws -> Swift.Void`
    )
  } else if (request !== null) {
    params.push(`_ data: ${typeOf(request.type)}`)
  }

  const data =
    request && !request.stream
      ? `, data: CompactEncoding.encode(${codecOf(request.type)}, data)`
      : ''

  let result = response === null ? null : typeOf(response.type)

  if (response?.stream) {
    result = `IncomingValues<${result}>`

    if (request?.stream) {
      lines.push(
        `let (outgoing, incoming) = try await rpc.createBidirectionalStream(command: ${command.id})`,
        `let stop = _write(OutgoingValues(stream: outgoing, encode: ${encoder(request.type)}), produce)`,
        `return IncomingValues(incoming, decode: ${decoder(response.type)}, finish: stop)`
      )
    } else {
      lines.push(
        `let stream = try await rpc.requestWithResponseStream(command: ${command.id}${data})`,
        `return IncomingValues(stream, decode: ${decoder(response.type)})`
      )
    }
  } else {
    let reply

    if (request?.stream) {
      lines.push(
        `let (outgoing, response) = try await rpc.streamRequest(command: ${command.id})`,
        `let stop = _write(OutgoingValues(stream: outgoing, encode: ${encoder(request.type)}), produce)`
      )
      reply = 'try await _reply(response, stop)'
    } else {
      params.push('timeout: Foundation.TimeInterval? = nil')
      reply = `try await rpc.request(${command.id}${data}, timeout: timeout)`
    }

    if (response === null) {
      lines.push(`_ = ${reply}`)
    } else {
      lines.push(`let reply = ${reply}`, `return try _decode(${codecOf(response.type)}, reply)`)
    }
  }

  return `\
public func ${member}(${params.join(', ')}) async throws${result ? ` -> ${result}` : ''} {
${indent(lines.join('\n'), 2)}
}
`
}

function typeOf(ref) {
  switch (ref.kind) {
    case 'primitive':
      return primitives[ref.name][0]
    case 'array':
      return `[${typeOf(ref.type)}]`
    case 'record':
      return `[Swift.String: ${typeOf(ref.type)}]`
    case 'optional':
      return `${typeOf(ref.type)}?`
    default:
      return pascal(ref.name)
  }
}

function codecOf(ref) {
  switch (ref.kind) {
    case 'primitive':
      return `CompactEncoding.Primitive.${primitives[ref.name][1]}()`
    case 'array':
      return `CompactEncoding.Primitive.Array(${codecOf(ref.type)})`
    case 'record':
      return `CompactEncoding.Primitive.Record(${codecOf(ref.type)})`
    case 'optional':
      return `_Optional(${codecOf(ref.type)})`
    default:
      return `_${pascal(ref.name)}Codec()`
  }
}

// Swift value types cannot contain themselves, so the cycles between types are broken by enums
// that are `indirect` and by struct fields that are boxed. Arrays and records already hold their
// values on the heap.
function indirections(json) {
  const types = new Map(json.types.map((type) => [type.name, type]))

  const inline = (ref) => {
    if (ref.kind === 'optional') return inline(ref.type)
    return types.has(ref.name) && ref.kind !== 'enum' ? [ref.name] : []
  }

  const reaches = (from, to, skip) => {
    const seen = new Set()
    const stack = [from]

    while (stack.length > 0) {
      const name = stack.pop()

      if (name === to) return true
      if (seen.has(name) || skip.has(name)) continue

      seen.add(name)

      for (const field of fieldsOf(types.get(name))) stack.push(...inline(field.type))
    }

    return false
  }

  const inCycle = (name) =>
    fieldsOf(types.get(name)).some((field) =>
      inline(field.type).some((next) => reaches(next, name, new Set()))
    )

  const enums = new Set(
    json.types
      .filter((type) => type.kind === 'variant' || type.kind === 'union')
      .filter((type) => inCycle(type.name))
      .map((type) => type.name)
  )

  const fields = new Set(
    json.types
      .filter((type) => type.kind === 'struct')
      .flatMap((type) =>
        type.fields.filter((field) =>
          inline(field.type).some((next) => reaches(next, type.name, enums))
        )
      )
  )

  return { enums, fields }
}

class Names {
  constructor(json, roles) {
    this.cases = new Map()

    const owners = new Map()

    const claim = (identifier, owner) => {
      if (reservedTypes.has(identifier)) {
        throw SchemaError.RESERVED_NAME(
          `${owner} is named '${identifier}' in Swift, which is reserved`
        )
      }

      const existing = owners.get(identifier)

      if (existing !== undefined) {
        throw SchemaError.DUPLICATE_NAME(
          `${existing} and ${owner} are both named '${identifier}' in Swift`
        )
      }

      owners.set(identifier, owner)
    }

    for (const type of json.types) {
      claim(pascal(type.name), `Type '${type.name}'`)

      for (const field of fieldsOf(type)) {
        if (field.name === '_') {
          throw SchemaError.RESERVED_NAME(`Type '${type.name}' has a field named '_'`)
        }
      }

      if (type.kind !== 'struct') this.cases.set(type.name, casesOf(type))
    }

    const claimNamespaces = (tree, role, path) => {
      for (const [namespace, nested] of tree.namespaces) {
        const inner = [...path, namespace]
        const name = namespaceName(role, inner)
        const owner = `Namespace '${inner.join('/')}' of role '${role}'`

        claim(name, owner)
        claim(name + 'Handlers', `The handlers of ${owner.toLowerCase()}`)
        claimNamespaces(nested, role, inner)
      }
    }

    for (const role of roles) {
      claim(pascal(role), `Role '${role}'`)
      claim(pascal(role) + 'Handlers', `The handlers of role '${role}'`)
      claimNamespaces(treeOf(json, role), role, [])
    }

    for (const command of json.commands) {
      const parts = command.name.split('/')

      for (const [i, part] of parts.entries()) {
        const name = camel(part)
        const what = i === parts.length - 1 ? 'Command' : 'Namespace'

        if (reservedMembers.has(name)) {
          throw SchemaError.RESERVED_NAME(
            `${what} '${parts.slice(0, i + 1).join('/')}' is named '${name}' in Swift, which is reserved`
          )
        }
      }
    }
  }

  caseOf(type, key) {
    return escape(this.cases.get(type.name).get(type.kind === 'union' ? unionKey(key) : key))
  }

  memberOf(command) {
    return escape(lastPart(command.name))
  }
}

// The fields of a type, where the types of a union are fields without names.
function fieldsOf(type) {
  switch (type.kind) {
    case 'struct':
      return type.fields
    case 'variant':
      return type.branches.flatMap((branch) => branch.fields)
    case 'union':
      return type.types.map((ref) => ({ name: null, type: ref }))
    default:
      return []
  }
}

// The cases of an enum, variant or union, by the value, branch or type that each stands for.
function casesOf(type) {
  const entries =
    type.kind === 'union'
      ? type.types.map((ref) => [unionKey(ref), unionKey(ref), `Type ${unionKey(ref)}`])
      : (type.kind === 'enum' ? type.values : type.branches.map((branch) => branch.value)).map(
          (value) => [value, caseName(value), `Value '${value}'`]
        )

  const cases = new Map()
  const owners = new Map()

  for (const [key, name, owner] of entries) {
    if (name === '') {
      throw SchemaError.INVALID_NAME(
        `${owner} of ${type.kind} '${type.name}' has no letters or digits to name it by in Swift`
      )
    }

    const existing = owners.get(name)

    if (existing !== undefined) {
      throw SchemaError.DUPLICATE_NAME(
        `${existing} and ${owner} of ${type.kind} '${type.name}' are both named '${name}' in Swift`
      )
    }

    owners.set(name, owner)
    cases.set(key, name)
  }

  return cases
}

// The case of a union that holds a type. A union holds at most one type of each kind, so only a
// named type can clash with an array or a record.
function unionKey(ref) {
  switch (ref.kind) {
    case 'primitive':
      return ref.name
    case 'array':
    case 'record':
      return ref.kind
    default:
      return camel(ref.name)
  }
}

// Values may be any string, so the case of a value is made of its letters and digits only.
function caseName(value) {
  const words = value.split(/[^A-Za-z0-9]+/).filter((word) => word !== '')

  if (words.length === 0) return ''

  const [first, ...rest] = words

  const name = [
    first === first.toUpperCase() ? first.toLowerCase() : first[0].toLowerCase() + first.slice(1),
    ...rest.map((word) => word[0].toUpperCase() + word.slice(1))
  ].join('')

  return /^[0-9]/.test(name) ? '_' + name : name
}

// Argument labels may be any keyword other than these.
function label(name) {
  return name === 'inout' || name === 'var' || name === 'let' ? '`' + name + '`' : name
}

function escape(name) {
  return keywords.has(name) ? '`' + name + '`' : name
}

// Namespaces are words of the name too, so that a type such as `blobs/blob` is `BlobsBlob`.
function camel(name) {
  return name.replace(/[-/]([a-z])/g, (_, letter) => letter.toUpperCase())
}

// The member of a command within its namespace, such as `put` for `blobs/put`.
function lastPart(name) {
  return camel(name.slice(name.lastIndexOf('/') + 1))
}

function pascal(name) {
  const camelCased = camel(name)

  return camelCased[0].toUpperCase() + camelCased.slice(1)
}

function literal(string) {
  const escapes = { '\\': '\\\\', '"': '\\"', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\0': '\\0' }

  let result = ''

  for (const char of string) {
    const code = char.codePointAt(0)

    if (char in escapes) result += escapes[char]
    else if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) result += `\\u{${code.toString(16)}}`
    else result += char
  }

  return '"' + result + '"'
}

function indent(code, n) {
  const padding = ' '.repeat(n)

  return code
    .split('\n')
    .map((line) => (line === '' ? line : padding + line))
    .join('\n')
}
