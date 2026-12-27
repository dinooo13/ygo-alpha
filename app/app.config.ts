export default defineAppConfig({
  ui: {
    // Duel Arena (docs/adr/0016-visual-design-system.md): arcane violet for
    // actions, Millennium gold for meaning, an indigo-tinted neutral. The
    // light-mode shades are pinned to AA-safe values in main.css.
    colors: {
      primary: 'brand',
      secondary: 'millennium',
      neutral: 'abyss',
      success: 'emerald',
      info: 'sky',
      warning: 'amber',
      error: 'rose',
    },
    button: {
      // The default `disabled:opacity-75` reads almost identically to an
      // active button (UX review #13, most visible on the deck editor's
      // `size="xs"` section buttons) — make disabled unmistakably inert.
      // Focus: a solid ring in the focus color (gold in dark mode) instead of
      // Nuxt UI's 25% tint, which nearly vanishes on the dark canvas.
      slots: {
        base: 'disabled:opacity-40 disabled:grayscale transition-[color,background-color,border-color,box-shadow,opacity] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
      },
      compoundVariants: [
        {
          // Dark mode keeps the saturated arcane violet with white text
          // (4.62:1) instead of Nuxt UI's pale primary-400 fill.
          color: 'primary',
          variant: 'solid',
          class: 'dark:text-on-primary dark:bg-primary-500 dark:hover:bg-primary-600 dark:active:bg-primary-600 dark:disabled:bg-primary-500 dark:aria-disabled:bg-primary-500',
        },
      ],
    },
    modal: {
      slots: {
        overlay: 'bg-scrim backdrop-blur-[2px]',
        content: 'rounded-xl ring-1 ring-default shadow-lift divide-default',
      },
    },
    slideover: {
      slots: {
        overlay: 'bg-scrim backdrop-blur-[2px]',
        content: 'ring-1 ring-default shadow-lift divide-default',
      },
    },
    badge: {
      slots: {
        base: 'font-medium',
      },
    },
    // Placeholders are text: `text-muted` (4.5:1+) instead of `text-dimmed`
    // (3:1, meant for icons), in both modes.
    // #134: the open menu grows to fit long option names, like set names;
    // the field keeps its width; labels wrap beyond the cap instead of being
    // cut (`text-clip` replaces the theme's `truncate` via tailwind-merge).
    select: {
      slots: {
        placeholder: 'truncate text-muted',
        content: 'w-auto min-w-(--reka-select-trigger-width) max-w-[min(32rem,calc(100vw-2rem))]',
        itemLabel: 'text-clip break-words',
      },
    },
    selectMenu: {
      slots: {
        placeholder: 'truncate text-muted',
        content: 'w-auto min-w-(--reka-combobox-trigger-width) max-w-[min(32rem,calc(100vw-2rem))]',
        itemLabel: 'text-clip break-words',
      },
    },
    inputMenu: {
      slots: {
        content: 'w-auto min-w-(--reka-combobox-trigger-width) max-w-[min(32rem,calc(100vw-2rem))]',
        itemLabel: 'text-clip break-words',
      },
    },
    input: {
      slots: {
        base: 'placeholder:text-muted',
      },
    },
    textarea: {
      slots: {
        base: 'placeholder:text-muted',
      },
    },
    // The assistant's thread (#203): one column with the same gap between all
    // messages. Answers are plain text over its full width, without avatar or
    // bubble; ChatThread.vue draws the user's muted bubble, since photos stand
    // above it. The actions are a row of their own under the message, there
    // on hover, on keyboard focus and always on touch. Under a question the
    // row reaches into the gap (`-mb-5`), so the answer stands close to it.
    chatMessages: {
      slots: {
        root: 'gap-5 lg:gap-6 px-0',
        viewport: 'sticky top-auto bottom-2 h-0 z-10',
        // 32px to look at, 44px to hit below `lg`.
        autoScroll: 'bottom-2 bg-default shadow-lift max-lg:after:absolute max-lg:after:-inset-1.5',
      },
    },
    chatMessage: {
      slots: {
        content: 'text-sm leading-6',
        actions: 'static mt-1 -ms-3.5 lg:-ms-1.5 empty:hidden [@media(hover:hover)]:has-focus-visible:opacity-100 motion-reduce:transition-none',
      },
      variants: {
        side: {
          right: {
            container: 'max-w-[85%]',
            actions: 'justify-end ms-0 lg:ms-0 -me-3.5 lg:-me-1.5 -mb-5',
          },
        },
        compact: {
          false: {
            container: 'gap-0 pb-0',
            content: 'space-y-3',
          },
        },
      },
    },
    // The assistant's composer (#203): a panel like the action cards. The
    // photos, the text and the toolbar share one inner edge. Focus comes from
    // Nuxt UI's built-in highlight (a primary ring and a soft outline while
    // the textarea is focused, like UInput). 16px text below `lg`, or iOS
    // zooms in on focus.
    chatPrompt: {
      slots: {
        root: 'gap-1.5 p-3 bg-default ring ring-default rounded-xl shadow-panel backdrop-blur-none transition-shadow motion-reduce:transition-none',
        base: 'px-1 py-1 text-base/6 lg:text-sm/6',
      },
    },
  },
})
