import {defineStore} from 'pinia';
import {type Component, computed, ref, shallowRef} from 'vue';

import {type InspectorBoard, inspectorBoard} from './inspectorBoards';

export const useRightSideMenuStore = defineStore('right-side-menu', () => {
    const inspectorComponent = shallowRef<Component>();
    const inspectorProps = ref<Record<string, unknown>>({});
    const inspectorDrawerVisible = ref(false);
    const hasSelection = computed(() => !!inspectorComponent.value);
    const isInspectorDrawerOpen = computed(
        () => inspectorDrawerVisible.value && hasSelection.value
    );

    async function showInspector(
        nextComponent: Component,
        nextProps: Record<string, unknown> = {}
    ) {
        inspectorComponent.value = nextComponent;
        inspectorProps.value = nextProps;
        inspectorDrawerVisible.value = true;
    }

    function showBoard(
        board: InspectorBoard,
        nextProps: Record<string, unknown> = {}
    ) {
        const component = inspectorBoard(board);
        if (!component) {
            throw new Error(`Inspector board "${board}" is not connected`);
        }
        return showInspector(component, nextProps);
    }

    function closeInspectorDrawer() {
        inspectorDrawerVisible.value = false;
    }

    function clearInspector() {
        inspectorComponent.value = undefined;
        inspectorProps.value = {};
        inspectorDrawerVisible.value = false;
    }

    return {
        inspectorComponent,
        inspectorProps,
        showInspector,
        showBoard,
        closeInspectorDrawer,
        clearInspector,
        inspectorDrawerVisible,
        hasSelection,
        isInspectorDrawerOpen
    };
});
