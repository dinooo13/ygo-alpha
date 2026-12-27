import { isNavigationFailure, NavigationFailureType } from 'vue-router'
import type { RouteLocationNormalized } from 'vue-router'

/**
 * Whether the user has left this page. A leave guard alone can't tell: it runs
 * first, and after it another guard, a newer navigation or a page whose code
 * doesn't load can still stop the navigation. `onReturn`: back here while the
 * next page was still loading, so this one was never gone.
 */
export function useRouteLeave(onReturn: () => void = () => {}) {
  const router = useRouter()
  const path = router.currentRoute.value.path
  let isLeft = false
  /** While a navigation away from here is under way. */
  let leaving: { to: RouteLocationNormalized, outcome: Promise<boolean>, resolve: (left: boolean) => void } | null = null

  function settle(left: boolean) {
    const isReturn = isLeft && !left
    isLeft = left
    leaving?.resolve(left)
    leaving = null
    if (isReturn) {
      onReturn()
    }
  }

  onBeforeRouteLeave((to) => {
    if (leaving) {
      // A newer navigation takes over from the one under way.
      leaving.to = to
      return
    }
    let resolve: (left: boolean) => void = () => {}
    const outcome = new Promise<boolean>(done => (resolve = done))
    leaving = { to, outcome, resolve }
  })

  const stopAfterEach = router.afterEach((to, _from, failure) => {
    // Cancelled by a newer navigation: that one's outcome counts.
    if (!isNavigationFailure(failure, NavigationFailureType.cancelled)) {
      settle(failure ? isLeft : to.path !== path)
    }
  })
  const stopOnError = router.onError((_error, to) => {
    if (leaving?.to === to) {
      settle(isLeft)
    }
  })
  onScopeDispose(() => {
    stopAfterEach()
    stopOnError()
    settle(true)
  })

  /** Waits for a navigation that is under way. */
  async function hasLeft(): Promise<boolean> {
    return leaving ? leaving.outcome : isLeft
  }

  return { hasLeft }
}
