import Schema from 'bare-rpc-schema'

interface GenerateOptions {
  /**
   * The roles to declare a class for. Defaults to both roles of the schema. A role left out frees
   * its names, such as `Bundle`, which clashes with `Foundation.Bundle` in a module with resources.
   */
  roles?: string[]
}

interface Dependency {
  /** The URL of the Swift package. */
  url: string
  /** The oldest version of the package that the source works with. */
  from: string
  /** The products of the package that the source imports. */
  products: string[]
}

interface Generated {
  /** The Swift source file. */
  source: string
  /** The Swift packages the source imports, by package identity. */
  dependencies: Record<string, Dependency>
}

/**
 * Generate a Swift source file with a class for each role of the schema.
 * @param schema - The schema to generate the source of.
 * @param opts - The options of the generation.
 * @throws A `TypeError` if a role of `opts.roles` is not a role of the schema. A `SchemaError` if
 * two names of the schema are the same in Swift, a name is reserved there, or an enum value or
 * variant branch has no letters or digits to name its case by.
 */
declare function generate(schema: Schema, opts?: GenerateOptions): Generated

declare namespace generate {
  /**
   * The name that the generated source gives a role or type, such as `BlobsBlob` for the type
   * `blobs/blob`. The handlers of the class of a role are of the type named `<className>Handlers`.
   */
  function className(name: string): string

  export { type GenerateOptions, type Dependency, type Generated }
}

export = generate
