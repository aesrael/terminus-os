package com.terminus.rec

import android.annotation.SuppressLint
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewTreeObserver
import kotlin.math.abs

/** Distances in pixels from the right and bottom edges of the screen. */
data class Spot(val right: Float, val bottom: Float)

/** Pure placement rules for the floating pill. */
object PillSpot {
    /** [at], moved as little as needed to keep a [w]×[h] view fully inside a [parentW]×[parentH] parent. */
    fun inside(at: Spot, w: Int, h: Int, parentW: Int, parentH: Int): Spot = Spot(
        at.right.coerceIn(0f, (parentW - w).coerceAtLeast(0).toFloat()),
        at.bottom.coerceIn(0f, (parentH - h).coerceAtLeast(0).toFloat()),
    )

    /** Before it is ever dragged: [rest] up from the corner, or [gap] above the message box if that is higher. */
    fun start(side: Float, rest: Float, gap: Float, composer: Int): Spot =
        Spot(side, if (composer > 0) maxOf(rest, composer + gap) else rest)
}

/** Lets a view anchored bottom-right be dragged anywhere in [parent]; a tap still clicks it. A dragged spot is
 *  remembered. Until then it keeps above [composer], so it never covers Send or Stop. */
@SuppressLint("ClickableViewAccessibility")
class FloatingPill(private val view: View, private val parent: View, private val prefs: Prefs, private val composer: List<View>) {
    private val density = view.resources.displayMetrics.density
    private val slop = ViewConfiguration.get(view.context).scaledTouchSlop
    private var dragging = false
    private var downX = 0f
    private var downY = 0f
    private var from = Spot(0f, 0f)
    private val onLayout = ViewTreeObserver.OnGlobalLayoutListener { place() }

    init {
        parent.viewTreeObserver.addOnGlobalLayoutListener(onLayout)
        view.setOnTouchListener { v, e ->
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = e.rawX; downY = e.rawY; dragging = false
                    from = Spot(-v.translationX, -v.translationY)
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = e.rawX - downX
                    val dy = e.rawY - downY
                    if (!dragging && (abs(dx) > slop || abs(dy) > slop)) dragging = true
                    if (dragging) move(Spot(from.right - dx, from.bottom - dy))
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (dragging) prefs.setPillSpot(-v.translationX / density, -v.translationY / density)
                    else if (e.actionMasked == MotionEvent.ACTION_UP) v.performClick()
                    dragging = false
                }
            }
            true
        }
    }

    fun detach() {
        if (parent.viewTreeObserver.isAlive) parent.viewTreeObserver.removeOnGlobalLayoutListener(onLayout)
    }

    /** Runs on every layout pass, so it does nothing while the view is hidden. */
    private fun place() {
        if (dragging || view.visibility != View.VISIBLE || view.width == 0) return
        val saved = prefs.pillSpot()
        move(if (saved != null) Spot(saved.first * density, saved.second * density)
            else PillSpot.start(14 * density, 84 * density, 8 * density, composerHeight()))
    }

    /** Translation only, which asks for no new layout. */
    private fun move(to: Spot) {
        val at = PillSpot.inside(to, view.width, view.height, parent.width, parent.height)
        view.translationX = -at.right
        view.translationY = -at.bottom
    }

    /** How far up from the bottom the message box and its chips reach; 0 when they aren't on screen. */
    private fun composerHeight(): Int {
        val origin = IntArray(2).also(parent::getLocationInWindow)
        val at = IntArray(2)
        var top = Int.MAX_VALUE
        for (v in composer) {
            if (!v.isShown || v.height == 0) continue
            v.getLocationInWindow(at)
            top = minOf(top, at[1] - origin[1])
        }
        return if (top == Int.MAX_VALUE) 0 else (parent.height - top).coerceAtLeast(0)
    }
}
