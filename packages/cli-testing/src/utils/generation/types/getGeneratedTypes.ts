import { readFileSync } from 'fs';
import { join } from 'path';
import { SyntaxKind, type Node } from 'typescript/ast';
import { isIdentifier, isTypeAliasDeclaration } from 'typescript/ast/is';
import { API } from 'typescript/sync';

export function getGeneratedTypes(modelName: string): string[] {
    const filePath = join(process.cwd(), `src/types/db/${modelName}.schema.ts`);

    try {
        const fileContent = readFileSync(filePath, 'utf-8');
        const api = new API();
        const retained = api.createSourceFile(filePath, fileContent);

        try {
            const exportedTypes: string[] = [];

            function visit(node: Node): void {
                if (
                    isTypeAliasDeclaration(node) &&
                    node.getModifiers()?.some(mod => mod.kind === SyntaxKind.ExportKeyword) &&
                    isIdentifier(node.name)
                ) {
                    exportedTypes.push(node.name.text);
                }

                node.forEachChild(visit);
            }

            visit(retained.sourceFile);
            return exportedTypes;
        } finally {
            retained.dispose();
            api.close();
        }
    } catch (error) {
        console.error(`Error parsing ${filePath}:`, error);
        return [];
    }
}

export function getExpectedTypes(modelName: string): string[] {
    // Based on the pattern observed in generated files, each model should have these types
    return [
        `${modelName}Document`,
        `Create${modelName}Input`,
        `Update${modelName}Input`
    ];
}
