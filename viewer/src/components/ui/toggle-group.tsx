import * as React from "react"
import { type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui"

import { toggleVariants } from "@/components/ui/toggle"

const ToggleGroupContext = React.createContext<
  VariantProps<typeof toggleVariants> & {
    spacing?: number
    orientation?: "horizontal" | "vertical"
  }
>({
  size: "default",
  variant: "default",
  spacing: 2,
  orientation: "horizontal",
})

function ToggleGroup({
  className,
  variant,
  size,
  spacing = 2,
  orientation = "horizontal",
  children,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Root> &
  VariantProps<typeof toggleVariants> & {
    spacing?: number
    orientation?: "horizontal" | "vertical"
  }) {
  const rootRef =
    React.useRef<React.ComponentRef<typeof ToggleGroupPrimitive.Root>>(null)

  // spacing=0 joins items into one segmented strip, but a wrapped
  // group has several visual rows: interior items then lack the
  // outer corners. Mark each visual line's first/last item
  // (data-row-start/end) so items can round the right corners.
  // Borders need no marking (they overlap, see ToggleGroupItem) and
  // radius changes never resize items, so observing sizes cannot loop.
  const markRowEdges = React.useCallback(() => {
    const root = rootRef.current
    if (!root || spacing !== 0) return
    const items = Array.from(
      root.querySelectorAll<HTMLElement>('[data-slot="toggle-group-item"]')
    )
    if (items.length === 0) return
    const coord = (el: HTMLElement) => {
      const rect = el.getBoundingClientRect()
      return orientation === "vertical" ? rect.left : rect.top
    }
    const starts = new Set<number>([0])
    const ends = new Set<number>()
    let lineCoord = coord(items[0])
    items.forEach((el, i) => {
      if (i === 0) return
      const c = coord(el)
      if (c > lineCoord + 1) {
        ends.add(i - 1)
        starts.add(i)
        lineCoord = c
      }
    })
    ends.add(items.length - 1)
    items.forEach((el, i) => {
      el.toggleAttribute("data-row-start", starts.has(i))
      el.toggleAttribute("data-row-end", ends.has(i))
    })
  }, [orientation, spacing])

  React.useLayoutEffect(() => {
    if (spacing !== 0) return
    markRowEdges()
    const onResize = () => markRowEdges()
    window.addEventListener("resize", onResize)
    const root = rootRef.current
    let observer: ResizeObserver | undefined
    if (root && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(onResize)
      observer.observe(root)
      root
        .querySelectorAll('[data-slot="toggle-group-item"]')
        .forEach((el) => observer?.observe(el))
    }
    return () => {
      window.removeEventListener("resize", onResize)
      observer?.disconnect()
      root
        ?.querySelectorAll('[data-slot="toggle-group-item"]')
        .forEach((el) => {
          el.removeAttribute("data-row-start")
          el.removeAttribute("data-row-end")
        })
    }
  }, [children, markRowEdges, spacing])

  return (
    <ToggleGroupPrimitive.Root
      ref={rootRef}
      data-slot="toggle-group"
      data-variant={variant}
      data-size={size}
      data-spacing={spacing}
      data-orientation={orientation}
      style={{ "--gap": spacing } as React.CSSProperties}
      className={cn(
        "group/toggle-group flex w-fit flex-row items-center rounded-lg data-[size=sm]:rounded-[min(var(--radius-md),10px)] data-vertical:flex-col data-vertical:items-stretch",
        // spacing=0 wrapped rows get a cross-axis gap that only
        // exists when the group actually wraps; a single row (the
        // desktop segmented look) is unchanged.
        spacing === 0
          ? orientation === "vertical"
            ? "gap-y-[--spacing(var(--gap))] gap-x-[--spacing(1)]"
            : "gap-x-[--spacing(var(--gap))] gap-y-[--spacing(1)]"
          : "gap-[--spacing(var(--gap))]",
        className
      )}
      {...props}
    >
      <ToggleGroupContext.Provider
        value={{ variant, size, spacing, orientation }}
      >
        {children}
      </ToggleGroupContext.Provider>
    </ToggleGroupPrimitive.Root>
  )
}

function ToggleGroupItem({
  className,
  children,
  variant = "default",
  size = "default",
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Item> &
  VariantProps<typeof toggleVariants>) {
  const context = React.useContext(ToggleGroupContext)

  // spacing=0 outline items overlap the previous item's border
  // (-ml-px/-mt-px) instead of dropping border-l-0/border-t-0, so
  // every item keeps all four borders — including the first item of
  // a wrapped row, which sits flush via :first/[data-row-start].
  return (
    <ToggleGroupPrimitive.Item
      data-slot="toggle-group-item"
      data-variant={context.variant || variant}
      data-size={context.size || size}
      data-spacing={context.spacing}
      className={cn(
        "shrink-0 group-data-[spacing=0]/toggle-group:rounded-none group-data-[spacing=0]/toggle-group:px-2 focus:z-10 focus-visible:z-10 group-data-[spacing=0]/toggle-group:has-data-[icon=inline-end]:pr-1.5 group-data-[spacing=0]/toggle-group:has-data-[icon=inline-start]:pl-1.5 group-data-horizontal/toggle-group:data-[spacing=0]:first:rounded-l-lg group-data-vertical/toggle-group:data-[spacing=0]:first:rounded-t-lg group-data-horizontal/toggle-group:data-[spacing=0]:last:rounded-r-lg group-data-vertical/toggle-group:data-[spacing=0]:last:rounded-b-lg group-data-horizontal/toggle-group:data-[spacing=0]:data-[variant=outline]:-ml-px group-data-horizontal/toggle-group:data-[spacing=0]:data-[variant=outline]:first:ml-0 group-data-horizontal/toggle-group:data-[spacing=0]:data-[variant=outline]:[&[data-row-start]]:ml-0 group-data-vertical/toggle-group:data-[spacing=0]:data-[variant=outline]:-mt-px group-data-vertical/toggle-group:data-[spacing=0]:data-[variant=outline]:first:mt-0 group-data-vertical/toggle-group:data-[spacing=0]:data-[variant=outline]:[&[data-row-start]]:mt-0 group-data-horizontal/toggle-group:data-[spacing=0]:[&[data-row-start]]:rounded-l-lg group-data-horizontal/toggle-group:data-[spacing=0]:[&[data-row-end]]:rounded-r-lg group-data-vertical/toggle-group:data-[spacing=0]:[&[data-row-start]]:rounded-t-lg group-data-vertical/toggle-group:data-[spacing=0]:[&[data-row-end]]:rounded-b-lg",
        toggleVariants({
          variant: context.variant || variant,
          size: context.size || size,
        }),
        className
      )}
      {...props}
    >
      {children}
    </ToggleGroupPrimitive.Item>
  )
}

export { ToggleGroup, ToggleGroupItem }
