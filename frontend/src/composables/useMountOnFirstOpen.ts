import {type Ref, ref, type WatchSource, watch} from 'vue';

// True from the first time `open` is true. Gate a lazily loaded dialog on it:
// its code loads on first open and it stays mounted for its close animation.
export function useMountOnFirstOpen(open: WatchSource<boolean>): Ref<boolean> {
    const mounted = ref(false);
    watch(
        open,
        (isOpen) => {
            if (isOpen) mounted.value = true;
        },
        {immediate: true}
    );
    return mounted;
}
