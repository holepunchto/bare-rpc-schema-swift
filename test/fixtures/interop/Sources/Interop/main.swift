import BareRPC
import Foundation

struct Failure: Error, CustomStringConvertible {
  let description: String
}

actor Notes {
  var received: [String] = []

  func add(_ note: String) {
    received.append(note)
  }
}

let sample = Everything(
  bool: true,
  uint: 300,
  uint8: 255,
  uint16: 65535,
  uint32: 4_294_967_295,
  uint64: 9_007_199_254_740_991,
  int: -300,
  int8: -128,
  int16: -32768,
  int32: -2_147_483_648,
  int64: -4_503_599_627_370_496,
  float32: 1.5,
  float64: -0.25,
  string: "hello",
  buffer: Data([0, 1, 255]),
  json: "{\"a\":[1,2]}",
  mode: .textPlain,
  points: [Point(x: 1, y: -1)],
  labels: ["a": "b"],
  note: nil,
  shapes: [.circle(radius: 2), .rect(width: 3, height: 4), .group(default: .none), .none],
  values: [.string("s"), .uint(1), .bool(false), .point(Point(x: 0, y: 0)), .array([.buffer(Data([1]))])],
  tree: Node(value: 1, next: Node(value: 2, children: []), children: [Node(value: 3, children: [])]),
  left: Left(right: Right(left: Left())),
  self: true
)

func expect(_ condition: Bool, _ what: String) throws {
  if !condition { throw Failure(description: "Unexpected result of \(what)") }
}

func check(_ guest: Guest) async throws {
  try expect(try await guest.hostEcho(sample) == sample, "hostEcho")

  var counted: [UInt] = []
  for try await n in try await guest.hostCount(3) { counted.append(n) }
  try expect(counted == [0, 1, 2], "hostCount")

  let sum = try await guest.hostSum { values in
    for value in [1, -2, 3] { try await values.write(value) }
  }
  try expect(sum == 2, "hostSum")

  var shouted: [String] = []
  let replies = try await guest.hostShout { values in
    try await values.write("a")
    try await values.write("b")
  }
  for try await reply in replies { shouted.append(reply) }
  try expect(shouted == ["A", "B"], "hostShout")

  let (stopped, stop) = AsyncStream<Void>.makeStream()

  do {
    let replies = try await guest.hostShout { values in
      defer { stop.finish() }
      while true { try await values.write("a") }
    }
    for try await _ in replies { break }
  }

  for await _ in stopped {}

  try expect(Mode.allCases.map(\.rawValue) == ["auto", "GET", "text/plain", "1080p", "self"], "Mode")

  try expect(try await guest.blobs.put(BlobsBlob(data: Data([1, 2, 3]))) == 3, "blobs.put")
  try await guest.blobs.index.add("x")

  try await guest.hostNote(7)
}

let input = AsyncStream<Data> { continuation in
  FileHandle.standardInput.readabilityHandler = { handle in
    let data = handle.availableData
    if data.isEmpty {
      handle.readabilityHandler = nil
      continuation.finish()
    } else {
      continuation.yield(data)
    }
  }
}

let transport = AnyTransport(input) { data in
  try FileHandle.standardOutput.write(contentsOf: data)
}

let notes = Notes()
let guest = Guest(transport)

guest.handle(
  GuestHandlers(
    count: { n, values, _ in
      for i in 0..<n { try await values.write(i) }
    },
    default: { _ in await notes.received.sorted() },
    echo: { value, _ in value },
    fail: { _ in throw Failure(description: "Nope") },
    mode: { mode, _ in mode },
    note: { note, _ in await notes.add(note) },
    ping: { _ in await notes.add("ping") },
    run: { _ in try await check(guest) },
    shout: { values, replies, _ in
      for try await value in values { try await replies.write(value.uppercased()) }
    },
    sum: { values, _ in
      var sum = 0
      for try await value in values { sum += value }
      return sum
    },
    blobs: GuestBlobsHandlers(
      changed: { n, _ in await notes.add("changed \(n)") },
      get: { n, _ in BlobsBlob(data: Data(repeating: 0, count: Int(n))) },
      index: GuestBlobsIndexHandlers(
        list: { _ in ["a", "b"] },
        swap: { _ in
          guest.blobs.index.handle(GuestBlobsIndexHandlers(list: { _ in ["c"] }))
        }
      )
    )
  )
)

try await guest.rpc.wait()
