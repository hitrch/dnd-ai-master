import { DefaultNamingStrategy, type NamingStrategyInterface } from "typeorm"
import { snakeCase } from "typeorm/util/StringUtils.js"

// Entities use camelCase in code, the database uses snake_case.
// The same strategy must be used by Nest and by the migrations CLI,
// otherwise migration:generate sees every column as renamed.
// Table names are not converted: each entity names its table explicitly.
export class SnakeNamingStrategy extends DefaultNamingStrategy implements NamingStrategyInterface {
  override columnName(
    propertyName: string,
    customName: string,
    embeddedPrefixes: string[],
  ): string {
    // An explicit name from @Column({ name }) is used as is.
    const name = customName || snakeCase(propertyName)
    return [...embeddedPrefixes.map(snakeCase), name].join("_")
  }

  override relationName(propertyName: string): string {
    return snakeCase(propertyName)
  }

  override joinColumnName(relationName: string, referencedColumnName: string): string {
    return snakeCase(`${relationName}_${referencedColumnName}`)
  }

  override joinTableName(
    firstTableName: string,
    secondTableName: string,
    firstPropertyName: string,
  ): string {
    return snakeCase(
      `${firstTableName}_${firstPropertyName.replaceAll(".", "_")}_${secondTableName}`,
    )
  }

  override joinTableColumnName(
    tableName: string,
    propertyName: string,
    columnName?: string,
  ): string {
    return snakeCase(`${tableName}_${columnName ?? propertyName}`)
  }
}
