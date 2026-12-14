const test = require('brittle')
const fs = require('fs')
const path = require('path')
const { spawn, spawnSync } = require('child_process')
const { Duplex } = require('bare-stream')
const Schema = require('bare-rpc-schema')
const javascript = require('bare-rpc-schema/javascript')
const generate = require('.')
const schema = require('./test/fixtures/schema')

const sample = {
  bool: true,
  uint: 300,
  uint8: 255,
  uint16: 65535,
  uint32: 4294967295,
  uint64: 2 ** 53 - 1,
  int: -300,
  int8: -128,
  int16: -32768,
  int32: -2147483648,
  int64: -(2 ** 52),
  float32: 1.5,
  float64: -0.25,
  string: 'hello',
  buffer: Buffer.from([0, 1, 255]),
  json: { a: [1, 2] },
  mode: 'text/plain',
  points: [{ x: 1, y: -1 }],
  labels: Object.assign(Object.create(null), { a: 'b' }),
  note: null,
  shapes: [
    { type: 'circle', radius: 2 },
    { type: 'rect', width: 3, height: 4 },
    { type: 'group', default: { type: 'none' } },
    { type: 'none' }
  ],
  values: ['s', 1, false, { x: 0, y: 0 }, [Buffer.from([1])]],
  tree: {
    value: 1,
    next: { value: 2, next: null, children: [] },
    children: [{ value: 3, next: null, children: [] }]
  },
  left: { right: { left: { right: null } } },
  self: true
}

test('values round-trip through Swift', { timeout: 600000 }, async (t) => {
  const { host } = start(t)

  t.alike(await host.echo(sample), sample)
})

test('streams in both directions', { timeout: 600000 }, async (t) => {
  const { host } = start(t)

  const counted = []
  for await (const n of host.count(3)) counted.push(n)
  t.alike(counted, [0, 1, 2])

  t.is(await host.sum([1, -2, 3]), 2)

  const shouted = []
  for await (const value of host.shout(['a', 'b'])) shouted.push(value)
  t.alike(shouted, ['A', 'B'])
})

test('errors of handlers reach the caller', { timeout: 600000 }, async (t) => {
  const { host } = start(t)

  await t.exception(host.fail(), /Nope/)
})

test('values that cannot be decoded reject the request', { timeout: 600000 }, async (t) => {
  const { host } = start(t)

  t.is(await host.mode('1080p'), '1080p')

  const { id } = schema.toJSON().commands.find((command) => command.name === 'mode')
  const request = host.rpc.request(id)

  request.send(Buffer.from([5]))

  await t.exception(request.reply(), /Invalid value of enum 'mode'/)
})

test('events reach their handlers', { timeout: 600000 }, async (t) => {
  const { host } = start(t)

  host.note('hello')
  host.ping()

  let notes = []
  while (notes.length < 2) notes = await host.default()

  t.alike(notes, ['hello', 'ping'])
})

test('namespaces reach their handlers', { timeout: 600000 }, async (t) => {
  const { host } = start(t)

  t.alike(await host.blobs.get(2), { data: Buffer.from([0, 0]) })
  t.alike(await host.blobs.index.list(), ['a', 'b'])

  host.blobs.changed(3)

  let notes = []
  while (notes.length < 1) notes = await host.default()

  t.alike(notes, ['changed 3'])
})

test('handlers of a namespace are replaced alone', { timeout: 600000 }, async (t) => {
  const { host } = start(t)

  await host.blobs.index.swap()

  t.alike(await host.blobs.index.list(), ['c'])
  await t.exception(host.blobs.index.swap(), /Unknown command/)
  t.alike(await host.blobs.get(1), { data: Buffer.from([0]) })
  t.is(await host.mode('auto'), 'auto')
})

test('Swift calls JavaScript', { timeout: 600000 }, async (t) => {
  const notes = []
  const added = []

  const { host } = start(t, {
    hostEcho: (value) => value,
    async *hostCount(n) {
      for (let i = 0; i < n; i++) yield i
    },
    async hostSum(values) {
      let sum = 0
      for await (const value of values) sum += value
      return sum
    },
    async *hostShout(values) {
      for await (const value of values) yield value.toUpperCase()
    },
    hostNote: (n) => notes.push(n),
    blobs: {
      put: (blob) => blob.data.length,
      index: { add: (name) => added.push(name) }
    }
  })

  await host.run()

  t.alike(notes, [7])
  t.alike(added, ['x'])
})

test('names that clash in Swift', (t) => {
  t.exception(() => generate(build((s) => s.struct('swift', fields))), /RESERVED_NAME/)
  t.exception(() => generate(build((s) => s.struct('bundle-handlers', fields))), /DUPLICATE_NAME/)
  t.exception(() => generate(build((s) => s.enum('mode', ['a-b', 'a_b']))), /DUPLICATE_NAME/)
  t.exception(() => generate(build((s) => s.enum('mode', ['+']))), /INVALID_NAME/)
  t.exception(
    () => generate(build((s) => s.struct('point', [{ name: '_', type: 'uint' }]))),
    /RESERVED_NAME/
  )
  t.exception(() => generate(build((s) => s.request('rpc', { server: 'bundle' }))), /RESERVED_NAME/)
  t.exception(
    () => generate(build((s) => s.use('handle', (s) => s.request('get', { server: 'bundle' })))),
    /RESERVED_NAME/
  )
  t.exception(
    () =>
      generate(
        build((s) => {
          s.struct('blobs-blob', fields)
          s.use('blobs', (s) => s.struct('blob', fields))
        })
      ),
    /DUPLICATE_NAME/
  )
  t.exception(
    () =>
      generate(
        build((s) => {
          s.struct('array', fields)
          s.union('value', ['array', { array: 'uint' }])
        })
      ),
    /DUPLICATE_NAME/
  )
})

test('only the roles given are declared', (t) => {
  const { source } = generate(
    build((s) => s.struct('bundle-handlers', fields)),
    { roles: ['host'] }
  )

  t.ok(source.includes('public final class Host:'))
  t.absent(source.includes('public final class Bundle:'))
  t.exception.all(() => generate(build(), { roles: ['guest'] }), /Unknown role 'guest'/)
})

const fields = [{ name: 'x', type: 'uint' }]

function build(define = () => {}) {
  const schema = new Schema({ roles: ['host', 'bundle'] })
  define(schema)
  return schema
}

const fixture = path.join(__dirname, 'test', 'fixtures', 'interop')

let built = null

// The fixture is built once, as building it the first time fetches and compiles its dependencies.
function buildFixture() {
  if (built) return built

  const { source, dependencies } = generate(schema)

  const packages = Object.values(dependencies).map(
    ({ url, from }) => `    .package(url: ${JSON.stringify(url)}, from: ${JSON.stringify(from)}),`
  )

  const products = Object.entries(dependencies).flatMap(([identity, { products }]) =>
    products.map(
      (product) =>
        `        .product(name: ${JSON.stringify(product)}, package: ${JSON.stringify(identity)}),`
    )
  )

  update(
    path.join(fixture, 'Package.swift'),
    `\
// swift-tools-version: 5.10
import PackageDescription

let package = Package(
  name: "Interop",
  platforms: [.macOS(.v13)],
  dependencies: [
${packages.join('\n')}
  ],
  targets: [
    .executableTarget(
      name: "Interop",
      dependencies: [
${products.join('\n')}
      ],
      swiftSettings: [.enableExperimentalFeature("StrictConcurrency"), .unsafeFlags(["-warnings-as-errors"])]
    )
  ]
)
`
  )

  update(path.join(fixture, 'Sources', 'Interop', 'Schema.swift'), source)

  const result = spawnSync('swift', ['build', '--package-path', fixture], { encoding: 'utf8' })

  if (result.status !== 0) {
    throw new Error('Building the fixture failed\n' + result.stdout + result.stderr)
  }

  built = path.join(fixture, '.build', 'debug', 'Interop')

  return built
}

function start(t, handlers = null) {
  const child = spawn(buildFixture(), { stdio: ['pipe', 'pipe', 'inherit'] })

  const stream = new Duplex({
    write(data, encoding, cb) {
      child.stdin.write(data, cb)
    },
    final(cb) {
      child.stdin.end(cb)
    }
  })

  child.stdout.on('data', (data) => stream.push(data))
  child.stdout.on('end', () => stream.push(null))

  t.teardown(() => {
    child.kill()
    stream.destroy()
  })

  const { Host } = load(schema)

  return { host: new Host(stream, handlers) }
}

function load(schema) {
  const { source } = javascript(schema)
  const module = { exports: {} }

  new Function('require', 'module', 'exports', source)(require, module, module.exports)

  return module.exports
}

// SwiftPM rebuilds what is newer than its last build, so a file is only written when it changes.
function update(file, content) {
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== content) {
    fs.writeFileSync(file, content)
  }
}
