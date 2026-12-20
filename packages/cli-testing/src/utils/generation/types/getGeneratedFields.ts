import { readFileSync } from 'fs';
import { join } from 'path';
import type { Node } from 'typescript/ast';
import {
    isCallExpression,
    isIdentifier,
    isObjectLiteralExpression,
    isPropertyAccessExpression,
    isPropertyAssignment,
    isStringLiteral,
    isVariableDeclaration,
} from 'typescript/ast/is';
import { API } from 'typescript/sync';

export function getGeneratedFields(modelName: string): string[] {
    const filePath = join(process.cwd(), `src/types/db/${modelName}.schema.ts`);

    try {
        const fileContent = readFileSync(filePath, 'utf-8');
        const schemaName = `${modelName.charAt(0).toUpperCase() + modelName.slice(1)}Schema`;
        const api = new API();
        const retained = api.createSourceFile(filePath, fileContent);

        try {
            const fields: string[] = [];

            function visit(node: Node): void {
                if (
                    isVariableDeclaration(node) &&
                    isIdentifier(node.name) &&
                    node.name.text === schemaName &&
                    node.initializer &&
                    isCallExpression(node.initializer)
                ) {
                    const callExpr = node.initializer;

                    if (
                        isPropertyAccessExpression(callExpr.expression) &&
                        isIdentifier(callExpr.expression.expression) &&
                        callExpr.expression.expression.text === 'z' &&
                        isIdentifier(callExpr.expression.name) &&
                        callExpr.expression.name.text === 'object'
                    ) {
                        const firstArg = callExpr.arguments[0];
                        if (firstArg && isObjectLiteralExpression(firstArg)) {
                            for (const property of firstArg.properties) {
                                if (
                                    isPropertyAssignment(property) &&
                                    (isIdentifier(property.name) || isStringLiteral(property.name))
                                ) {
                                    fields.push(property.name.text);
                                }
                            }
                        }
                    }
                }

                node.forEachChild(visit);
            }

            visit(retained.sourceFile);
            return fields;
        } finally {
            retained.dispose();
            api.close();
        }
    } catch (error) {
        console.error(`Error parsing ${filePath}:`, error);
        return [];
    }
}
