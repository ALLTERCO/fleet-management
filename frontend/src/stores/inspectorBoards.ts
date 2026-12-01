import type {Component} from 'vue';

/** Boards that open each other. They navigate by name so no board imports another. */
export type InspectorBoard = 'device' | 'entity' | 'group' | 'bleDevice';

type InspectorBoards = Readonly<Record<InspectorBoard, Component>>;

// main.ts wires the board registry in from helpers/components.
let boards: InspectorBoards | undefined;

export function connectInspectorBoards(next: InspectorBoards): void {
    boards = next;
}

export function inspectorBoard(board: InspectorBoard): Component | undefined {
    return boards?.[board];
}
