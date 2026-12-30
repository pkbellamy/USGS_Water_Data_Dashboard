import * as d3 from 'd3';
import { QUALIFIER_CODES, getParamName, getParamUnit } from '../constants.js';
import { buildPercentileBandData, validReadings, classifyCondition, CONDITION_DISPLAY } from '../utils/stats.js';
import { escapeHtml } from '../utils/format.js';
import { toClock, fromClock, toMonthDay, zoneLabel } from '../utils/timezone.js';
const MIN_CHART_ZOOM = 1;
const MAX_CHART_ZOOM = 10;
const MIN_CHART_HEIGHT = 220;
const BANDS = [['pct-outer', 'P10', 'P25'], ['pct-outer', 'P75', 'P90'], ['pct-normal', 'P25', 'P75']];

// ── Naming convention ─────────────────────────────────────────────────────────
// Module-level state and private helpers use the `_` prefix (_zoom, _currentX,
// _tooltip, _chartState, _makeYScale, _buildScales, _drawSeries, _buildTooltip,
// _updateLegend, _zoomed). Exported functions (renderChart, updateChartOverlays,
// resetZoom, zoomIn, zoomOut) do not.

// ── Module-level state ────────────────────────────────────────────────────────
let _zoom       = null;   // d3.zoom behavior (reset on each renderChart call)
let _currentX   = null;   // current (possibly zoomed) x scale
let _tooltip    = null;   // persistent tooltip div — created once, reused across renders
let _chartState = null;   // cached render context for incremental overlay updates
let _drawnSize  = null;   // size of #chart right after the last render

const _fmtClock = d3.utcFormat('%b %d, %Y %I:%M %p');
const _fmtDay   = d3.utcFormat('%m/%d');
const _fmtHour  = d3.utcFormat('%-I %p');
const _fmtMin   = d3.utcFormat('%-I:%M %p');

/** A reading's time on the gage's clock, e.g. "Jul 04, 2026 02:15 PM CDT", as escaped HTML. */
function _fmtDate(date, zone) {
    return `${_fmtClock(toClock(date, zone))} ${escapeHtml(zoneLabel(date, zone))}`;
}

/**
 * Tick labels for times on the gage's clock: the date at midnight and the time in between.
 * If no tick is at midnight, the first one gives both.
 */
function _tickLabels(clocks) {
    const isMidnight = c => c.getTime() % 86_400_000 === 0;
    const dated      = clocks.some(isMidnight);
    return clocks.map((c, i) => {
        if (isMidnight(c)) return _fmtDay(c);
        const time = (c.getUTCMinutes() ? _fmtMin : _fmtHour)(c);
        return i === 0 && !dated ? `${_fmtDay(c)} ${time}` : time;
    });
}

/**
 * Bottom axis with ticks at round times on the gage's clock. d3's own time scale would
 * place and label them in the viewer's time zone.
 */
function _xAxis(x, width, zone) {
    const clocks = d3.scaleUtc().domain(x.domain().map(d => toClock(d, zone))).ticks(width > 600 ? 8 : 5);
    const labels = _tickLabels(clocks);
    return d3.axisBottom(x)
        .tickValues(clocks.map(t => fromClock(t, zone)))
        .tickFormat((_, i) => labels[i]);
}

/** Axis title naming the time zone in use, e.g. "Date (CST/CDT)". */
function _dateAxisLabel(x, zone) {
    return `Date (${[...new Set(x.domain().map(d => zoneLabel(d, zone)))].join('/')})`;
}

// ── Zoom controls ─────────────────────────────────────────────────────────────

export function zoomIn() {
    _zoomBy(1.5);
}

export function zoomOut() {
    _zoomBy(0.75);
}

// d3 keeps the zoom level on the element, so this must be the one that the wheel acts on
function _zoomBy(factor) {
    _chartState?.svg.transition().call(_zoom.scaleBy, factor);
}

// ── Private helpers ───────────────────────────────────────────────────────────

/** Compute a padded linear Y scale for the given data points. */
function _makeYScale(dataPoints, height) {
    const vals = validReadings(dataPoints).map(d => d.value);
    const yMin = d3.min(vals);
    const yMax = d3.max(vals);
    const pad  = (yMax - yMin) * 0.1 || Math.abs(yMax) * 0.1 || 1;
    // Don't drop below zero if all values are non-negative
    const lower = yMin - pad < 0 && yMin >= 0 ? 0 : yMin - pad;
    return d3.scaleLinear().domain([lower, yMax + pad]).nice().range([height, 0]);
}

/** The left axis carries the first series' unit; a series in any other unit goes on the right. */
function _isRightAxis(series, seriesArray) {
    return getParamUnit(series.parameterCode) !== getParamUnit(seriesArray[0].parameterCode);
}

/** Axis title for the series on one axis: names the parameter only if they all share it. */
function _axisLabel(seriesOnAxis) {
    const code = seriesOnAxis[0].parameterCode;
    const unit = getParamUnit(code);
    return seriesOnAxis.every(s => s.parameterCode === code) ? `${getParamName(code)} (${unit})` : unit;
}

/**
 * Build shared x/y scales from series data.
 * @returns {{ x: d3.ScaleTime, y: d3.ScaleLinear, yRight: d3.ScaleLinear|null,
 *             yForSeries: d3.ScaleLinear[] }}
 */
function _buildScales(seriesArray, width, height, needsDualY) {
    // Missing readings count toward the date range, so an outage at either end shows as a gap
    let minT = Infinity, maxT = -Infinity;
    for (const s of seriesArray) {
        for (const d of s.data) {
            const t = d.date.getTime();
            if (t < minT) minT = t;
            if (t > maxT) maxT = t;
        }
    }
    const x = d3.scaleTime().domain([new Date(minT), new Date(maxT)]).range([0, width]);

    const dataFor    = right => seriesArray.filter(s => _isRightAxis(s, seriesArray) === right).flatMap(s => s.data);
    const y          = _makeYScale(dataFor(false), height);
    const yRight     = needsDualY ? _makeYScale(dataFor(true), height) : null;
    const yForSeries = seriesArray.map(s => _isRightAxis(s, seriesArray) ? yRight : y);

    return { x, y, yRight, yForSeries };
}

/** Line generator that breaks at missing readings. */
function _lineGen(x, y) {
    return d3.line().defined(d => d.value !== null)
        .x(d => x(d.date)).y(d => y(d.value)).curve(d3.curveMonotoneX);
}

/** Area generator that breaks at missing readings. */
function _areaGen(x, y, height) {
    return d3.area().defined(d => d.value !== null)
        .x(d => x(d.date)).y0(height).y1(d => y(d.value)).curve(d3.curveMonotoneX);
}

/** Area generator for one percentile band. */
function _bandArea(x, y, low, high) {
    return d3.area().x(d => x(d.date)).y0(d => y(d[low])).y1(d => y(d[high])).curve(d3.curveMonotoneX);
}

/** Mean, minimum and maximum of a single-series chart. */
function _summary([{ data }]) {
    const values = validReadings(data).map(d => d.value);
    return { mean: d3.mean(values), min: d3.min(values), max: d3.max(values) };
}

/** Names of the USGS quality codes on a reading, as escaped HTML. */
function _qualifierText(d) {
    return (d.qualifiers || []).map(q => escapeHtml(QUALIFIER_CODES[q]?.short || q)).join(', ');
}

/**
 * Append area and line paths for each series into dataG.
 */
function _drawSeries(dataG, seriesArray, x, yForSeries, height, isMulti) {
    seriesArray.forEach((s, i) => {
        const lineGen = _lineGen(x, yForSeries[i]);

        if (!isMulti) {
            const areaGen = _areaGen(x, yForSeries[i], height);
            dataG.append('path').datum(s.data).attr('class', 'area-main').attr('d', areaGen);
            dataG.append('path').datum(s.data).attr('class', 'line-main').attr('d', lineGen);
        } else {
            dataG.append('path').datum(s.data)
                .attr('class', `line-series line-series-${i}`)
                .attr('fill', 'none')
                .attr('stroke', s.color)
                .attr('stroke-width', 2.5)
                .attr('stroke-linecap', 'round')
                .attr('d', lineGen);
        }
    });
}

/** Show the tooltip beside the pointer, on the side where it fits in the window. */
function _showTooltip(html, pageX, pageY) {
    // Measured in the corner: near the right edge the browser would squeeze it
    _tooltip.html(html).style('left', '0px').style('top', '0px').style('opacity', 1);
    const { offsetWidth: w, offsetHeight: h } = _tooltip.node();
    const { clientWidth, clientHeight }       = document.documentElement;
    const left = pageX + 15 + w > window.scrollX + clientWidth ? pageX - 15 - w : pageX + 15;
    const top  = Math.min(pageY - 15, window.scrollY + clientHeight - h - 5);
    _tooltip.style('left', `${Math.max(left, window.scrollX)}px`).style('top', `${Math.max(top, window.scrollY)}px`);
}

/**
 * Attach tooltip overlay (focus dots + mousemove/mouseout handlers) to the chart.
 * Percentile data usually arrives after the chart is drawn, so the handler reads it
 * from `state` on every event instead of taking a copy.
 * @returns {{ focusGroups: d3.Selection[] }}
 */
function _buildTooltip(state) {
    const { svg, dataG, seriesArray, y, yForSeries, width, height, needsDualY, isMulti, zone } = state;
    if (!_tooltip) _tooltip = d3.select('body').append('div').attr('class', 'tooltip');
    const tooltip = _tooltip.style('opacity', 0);
    const bisect  = d3.bisector(d => d.date).left;

    const focusGroups = seriesArray.map(s => {
        const g = dataG.append('g').style('display', 'none');
        g.append('circle').attr('r', 5)
            .attr('fill', s.color).attr('stroke', 'white').attr('stroke-width', 2);
        return g;
    });

    svg.append('rect')
        .attr('width', width).attr('height', height)
        .style('fill', 'none').style('pointer-events', 'all')
        .on('mousemove touchmove', function(event) {
            if (event.touches?.length > 1) return;
            event.preventDefault();
            const [xPos]  = d3.pointer(event);
            const x0      = _currentX.invert(xPos);
            const pageX   = event.touches ? event.touches[0].pageX : event.pageX;
            const pageY   = event.touches ? event.touches[0].pageY : event.pageY;

            if (!isMulti) {
                const s  = seriesArray[0];
                const ys = y;
                const i  = bisect(s.data, x0, 1);
                const d0 = s.data[i - 1];
                const d1 = s.data[i];
                const d  = d1 && (x0 - d0.date > d1.date - x0) ? d1 : d0;
                if (!d) return;

                const missing  = d.value === null;
                const qualText = _qualifierText(d);
                focusGroups[0].style('display', missing ? 'none' : null);
                if (!missing) focusGroups[0].attr('transform', `translate(${_currentX(d.date)},${ys(d.value)})`);

                let pctText = '';
                const { currentPercentileData } = state;
                if (!missing && currentPercentileData && currentPercentileData !== 'error') {
                    const pct = currentPercentileData.get(toMonthDay(d.date, s.zone));
                    const key = classifyCondition(d.value, pct);
                    if (key) {
                        pctText = `<div class="tooltip-stat">${CONDITION_DISPLAY[key].tooltip}<br>Normal: ${pct.P25.toFixed(1)}–${pct.P75.toFixed(1)} ${getParamUnit(s.parameterCode)}</div>`;
                    }
                }

                _showTooltip(`
                        <div class="tooltip-date">${_fmtDate(d.date, s.zone)}</div>
                        <div class="tooltip-value">${missing ? 'No reading' : `${d.value.toFixed(2)} ${getParamUnit(s.parameterCode)}`}</div>
                        ${qualText ? `<div class="tooltip-qualifier">${qualText}</div>` : ''}
                        ${pctText}`, pageX, pageY);

            } else {
                // Multi-series tooltip
                let headerDate = null;
                const rows = seriesArray.map((s, si) => {
                    const ys  = yForSeries[si];
                    const idx = bisect(s.data, x0, 1);
                    const d0  = s.data[idx - 1];
                    const d1  = s.data[idx];
                    if (!d0) return `<div class="tooltip-value" style="color:${s.color};opacity:0.4;">${escapeHtml(s.siteName)}: no data</div>`;
                    const d = d1 && (x0 - d0.date > d1.date - x0) ? d1 : d0;
                    if (si === 0) headerDate = d.date;
                    if (d.value === null) {
                        focusGroups[si].style('display', 'none');
                        return `<div class="tooltip-value" style="color:${s.color};opacity:0.4;">${escapeHtml(s.siteName)}: no reading</div>`;
                    }
                    focusGroups[si].attr('transform', `translate(${_currentX(d.date)},${ys(d.value)})`);
                    focusGroups[si].style('display', null);
                    const axisLabel = needsDualY ? ` <span class="tooltip-axis">(${_isRightAxis(s, seriesArray) ? 'R' : 'L'})</span>` : '';
                    return `<div class="tooltip-value" style="color:${s.color};">${escapeHtml(s.siteName)}: ${d.value.toFixed(2)} ${getParamUnit(s.parameterCode)}${axisLabel}</div>`;
                });

                if (!headerDate) return;

                _showTooltip(`<div class="tooltip-date">${_fmtDate(headerDate, zone)}</div>${rows.join('')}`, pageX, pageY);
            }
        })
        .on('mouseout touchend touchcancel', () => {
            focusGroups.forEach(g => g.style('display', 'none'));
            tooltip.style('opacity', 0);
        });

    return { focusGroups };
}

// ── Main chart renderer ───────────────────────────────────────────────────────

/**
 * Render the D3 chart into #chart.
 * @param {Array<{data: Array<{date: Date, value: number|null}>, parameterCode: string,
 *               siteName: string, siteCode: string, zone: object, color: string}>} seriesArray
 *   Times are shown in the time zone of the first series.
 * @param {import('../api/usgs.js').PercentileData} currentPercentileData
 * @param {{ showBands?: boolean, showStats?: boolean }} [opts]
 *   showBands — render P10/P25/P75/P90 shaded bands (requires valid percentile data)
 *   showStats — render mean/min/max reference lines and update the stats legend
 */
export function renderChart(seriesArray, currentPercentileData, { showBands = false, showStats = false } = {}) {
    const isMulti = seriesArray.length > 1;
    const { zone } = seriesArray[0];

    const container = document.getElementById('chart');
    container.innerHTML = '';

    // Dual-Y axis when primary and comparison series have different units
    const unit0      = getParamUnit(seriesArray[0].parameterCode);
    const needsDualY = seriesArray.some(s => _isRightAxis(s, seriesArray));

    const margin = { top: 20, right: needsDualY ? 70 : 30, bottom: 70, left: 70 };
    const width  = container.clientWidth - margin.left - margin.right;

    // Fill in the legend first: the layout then leaves #chart the height that remains
    if (isMulti) _showComparisonLegend(seriesArray);
    else if (showStats) _updateLegend(_summary(seriesArray), seriesArray[0].parameterCode, currentPercentileData, showBands);
    const availH = Math.max(container.clientHeight, MIN_CHART_HEIGHT);
    const height = availH - margin.top - margin.bottom;

    const svgEl = d3.select(container)
        .append('svg')
        .attr('width',  width  + margin.left + margin.right)
        .attr('height', height + margin.top  + margin.bottom);

    // Clip rect for zoom
    svgEl.append('defs')
        .append('clipPath')
        .attr('id', 'chart-clip')
        .append('rect')
        .attr('width', width)
        .attr('height', height);

    const svg   = svgEl.append('g').attr('transform', `translate(${margin.left},${margin.top})`);
    const dataG = svg.append('g').attr('clip-path', 'url(#chart-clip)');
    // bandG sits at the bottom of dataG so bands are always drawn beneath series paths
    const bandG = dataG.append('g').attr('class', 'band-layer');

    // ── Scales ────────────────────────────────────────────────────────────────
    const { x, y, yRight, yForSeries } = _buildScales(seriesArray, width, height, needsDualY);
    _currentX = x;

    // ── Area gradient (single-series) ─────────────────────────────────────────
    if (!isMulti) {
        const grad = svgEl.select('defs').append('linearGradient')
            .attr('id', 'areaGradient')
            .attr('x1', '0%').attr('y1', '0%').attr('x2', '0%').attr('y2', '100%');
        grad.append('stop').attr('offset', '0%')
            .attr('stop-color', seriesArray[0].color).attr('stop-opacity', 0.6);
        grad.append('stop').attr('offset', '100%')
            .attr('stop-color', seriesArray[0].color).attr('stop-opacity', 0.1);
    }

    // ── Grid lines ────────────────────────────────────────────────────────────
    svg.append('g').attr('class', 'grid')
        .call(d3.axisLeft(y).tickSize(-width).tickFormat(''));

    // ── Draw series ───────────────────────────────────────────────────────────
    _drawSeries(dataG, seriesArray, x, yForSeries, height, isMulti);

    // ── X axis ───────────────────────────────────────────────────────────────
    svg.append('g').attr('class', 'axis axis-bottom')
        .attr('transform', `translate(0,${height})`)
        .call(_xAxis(x, width, zone));

    // ── Left Y axis ───────────────────────────────────────────────────────────
    svg.append('g').attr('class', 'axis axis-left').call(d3.axisLeft(y));

    // ── Right Y axis (dual-Y) ─────────────────────────────────────────────────
    if (needsDualY) {
        svg.append('g').attr('class', 'axis axis-right')
            .attr('transform', `translate(${width},0)`)
            .call(d3.axisRight(yRight));

        svg.append('text')
            .attr('transform', 'rotate(90)')
            .attr('y', -(width + margin.right - 15))
            .attr('x', height / 2)
            .attr('dy', '1em')
            .style('text-anchor', 'middle')
            .style('font-family', 'Courier Prime, monospace')
            .style('font-size', '12px')
            .style('fill', '#666')
            .text(_axisLabel(seriesArray.filter(s => _isRightAxis(s, seriesArray))));
    }

    // ── Axis labels ───────────────────────────────────────────────────────────
    const leftLabel = (isMulti && !needsDualY)
        ? unit0
        : _axisLabel(seriesArray.filter(s => !_isRightAxis(s, seriesArray)));

    svg.append('text')
        .attr('transform', 'rotate(-90)')
        .attr('y', 0 - margin.left + 15)
        .attr('x', 0 - (height / 2))
        .attr('dy', '1em')
        .style('text-anchor', 'middle')
        .style('font-family', 'Courier Prime, monospace')
        .style('font-size', '12px')
        .style('fill', '#666')
        .text(leftLabel);

    svg.append('text')
        .attr('transform', `translate(${width / 2},${height + margin.bottom - 28})`)
        .style('text-anchor', 'middle')
        .style('font-family', 'Courier Prime, monospace')
        .style('font-size', '12px')
        .style('fill', '#666')
        .text(_dateAxisLabel(x, zone));

    // ── Cache context for overlay updates, tooltip and zoom ───────────────────
    _chartState = {
        seriesArray, currentPercentileData, showBands, showStats, x, y, yRight, yForSeries,
        svg, dataG, bandG, pctBandData: null, pctHasGaps: false,
        width, height, margin, isMulti, needsDualY, zone,
    };
    const state = _chartState;

    _buildTooltip(state);

    // ── Zoom ──────────────────────────────────────────────────────────────────
    _zoom = d3.zoom()
        .scaleExtent([MIN_CHART_ZOOM, MAX_CHART_ZOOM])
        .extent([[0, 0], [width, height]])
        .on('zoom', event => _zoomed(event, state));

    svg.call(_zoom);
    updateChartOverlays({ showBands, showStats, pctData: currentPercentileData });
    _drawnSize = _chartSize();
}

// ── Resizing ──────────────────────────────────────────────────────────────────

function _chartSize() {
    const { clientWidth, clientHeight } = document.getElementById('chart');
    return `${clientWidth}x${clientHeight}`;
}

/** Redraw the chart whenever its place on the page changes size. Call once. */
export function watchChartSize() {
    let timer;
    const redraw = () => {
        if (_chartState && d3.active(_chartState.svg.node())) later();   // let a zoom animation finish
        else _redrawIfResized();
    };
    const later = () => {
        clearTimeout(timer);
        timer = setTimeout(redraw, 100);
    };
    new ResizeObserver(later).observe(document.getElementById('chart'));
}

/** Draw the chart again at its new size, zoomed to the same dates. */
function _redrawIfResized() {
    // An error message may have replaced the chart
    if (!_chartState?.svg.node().isConnected || _chartSize() === _drawnSize) return;
    const { seriesArray, currentPercentileData, showBands, showStats, svg, width } = _chartState;
    if (document.getElementById('chart').clientWidth === 0) return;
    const { k, x, y } = d3.zoomTransform(svg.node());
    svg.interrupt();
    renderChart(seriesArray, currentPercentileData, { showBands, showStats });
    const { svg: newSvg, width: newWidth } = _chartState;
    newSvg.call(_zoom.transform, d3.zoomIdentity.translate(x * newWidth / width, y).scale(k));
}

/**
 * Forget the current chart. Call when a load starts, so overlay toggles and late
 * percentile data cannot act on the previous gage's chart.
 */
export function clearChartState() {
    _chartState = null;
    _currentX   = null;
    _zoom       = null;
    _tooltip?.style('opacity', 0);
}

// ── Incremental overlay updates ───────────────────────────────────────────────

/**
 * Update band and stat-line overlays in-place without rebuilding the SVG.
 * Call instead of renderChart when only showBands/showStats changed, or when
 * percentile data arrives asynchronously.
 * @param {{ showBands?: boolean, showStats?: boolean, pctData?: PercentileData }} [opts]
 *   pctData — if provided, updates cached percentile data and recomputes band data
 */
export function updateChartOverlays({ showBands = false, showStats = false, pctData } = {}) {
    if (!_chartState) return;
    Object.assign(_chartState, { showBands, showStats });

    // Update cached percentile data if new data arrived
    if (pctData !== undefined) {
        _chartState.currentPercentileData = pctData;
        if (!_chartState.isMulti && pctData && pctData !== 'error' && pctData !== false) {
            const [xStart, xEnd] = _chartState.x.domain();
            const { data, hasGaps } = buildPercentileBandData(xStart, xEnd, pctData, _chartState.zone);
            _chartState.pctBandData = data;
            _chartState.pctHasGaps = hasGaps;
        } else {
            _chartState.pctBandData = null;
            _chartState.pctHasGaps = false;
        }
    }

    const { seriesArray, currentPercentileData, y, svg, bandG,
            pctBandData, pctHasGaps, width, height, margin, isMulti } = _chartState;

    // ── Bands ─────────────────────────────────────────────────────────────────
    // Use _currentX so bands reflect the current zoom level
    bandG.selectAll('*').remove();
    svg.selectAll('.pct-gap-notice').remove();
    if (pctBandData?.length && showBands && !isMulti) {
        for (const [cls, low, high] of BANDS) {
            bandG.append('path').attr('class', `percentile-band ${cls}`)
                .attr('d', _bandArea(_currentX, y, low, high)(pctBandData));
        }
        if (pctHasGaps) {
            svg.append('text')
                .attr('class', 'pct-gap-notice')
                .attr('x', width)
                .attr('y', height + margin.bottom - 2)
                .attr('text-anchor', 'end')
                .text('* Percentile band incomplete — historical data unavailable for some dates');
        }
    }

    // ── Stat lines ────────────────────────────────────────────────────────────
    svg.selectAll('.stats-line').remove();
    if (!isMulti && showStats) {
        const summary = _summary(seriesArray);
        [[summary.mean, '#2d5016'], [summary.min, '#c33'], [summary.max, '#c33']].forEach(([v, color]) => {
            svg.append('line').attr('class', 'stats-line')
                .attr('x1', 0).attr('x2', width)
                .attr('y1', y(v)).attr('y2', y(v)).attr('stroke', color);
        });
        _updateLegend(summary, seriesArray[0].parameterCode, currentPercentileData, showBands);
    } else if (!isMulti) {
        // Hide legend for single-series when stats are off
        // (multi-series legend is managed by renderChart and is never hidden here)
        document.getElementById('legend').style.display = 'none';
    }
}

/**
 * Reset zoom to the base scale without re-rendering the SVG.
 * No-op if no chart has been rendered yet.
 */
export function resetZoom() {
    if (!_chartState || !_zoom) return;
    _chartState.svg.transition().call(_zoom.transform, d3.zoomIdentity);
}

// ── Legends ──────────────────────────────────────────────────────────────────

function _showComparisonLegend(seriesArray) {
    const legend = document.getElementById('legend');
    legend.innerHTML = seriesArray.map(s => `
        <div class="legend-item">
            <div class="legend-color" style="background:${s.color};"></div>
            <span>${escapeHtml(s.siteName)} — ${escapeHtml(getParamName(s.parameterCode))}</span>
        </div>`).join('');
    legend.style.display = 'flex';
}

/**
 * Update the #legend element for a single-series chart.
 * Called only from within renderChart / updateChartOverlays when showStats is true.
 * Moved here from stats.js (W5-E) to eliminate the peer-module import.
 */
function _updateLegend({ mean, min, max }, paramCode, currentPercentileData, showBands = false) {
    const legend = document.getElementById('legend');
    const unit   = getParamUnit(paramCode);

    const pctLegend = (currentPercentileData && currentPercentileData !== 'error' && showBands) ? `
        <div class="legend-item">
            <div class="legend-pct-swatch" style="background:rgba(70,130,180,0.25);"></div>
            <span>Normal range (25th–75th)</span>
        </div>
        <div class="legend-item">
            <div class="legend-pct-swatch" style="background:rgba(70,130,180,0.12);"></div>
            <span>Low/High range (10th–90th)</span>
        </div>` : '';

    legend.innerHTML = `
        <div class="legend-item">
            <div class="legend-color" style="background:#4682b4;"></div>
            <span>${getParamName(paramCode)} values</span>
        </div>
        <div class="legend-item">
            <div class="legend-dash" style="border-color:#2d5016;"></div>
            <span>Mean: ${mean.toFixed(2)} ${unit}</span>
        </div>
        <div class="legend-item">
            <div class="legend-dash" style="border-color:#c33;"></div>
            <span>Min: ${min.toFixed(2)} · Max: ${max.toFixed(2)} ${unit}</span>
        </div>
        ${pctLegend}`;

    legend.style.display = 'flex';
}

// ── Internal zoom handler ─────────────────────────────────────────────────────

/**
 * D3 zoom event handler. `state` is the _chartState object of the chart this handler
 * was attached to. updateChartOverlays mutates that object, so percentile bands that
 * arrive after the first render are included. Events from a chart that has since been
 * replaced (e.g. the tail of a zoom transition) are ignored.
 */
function _zoomed(event, state) {
    if (state !== _chartState) return;
    const { x, y, yForSeries, seriesArray, svg, bandG, pctBandData, width, height, isMulti, zone } = state;
    const newX = event.transform.rescaleX(x);
    _currentX  = newX;

    svg.select('.axis-bottom')
        .call(_xAxis(newX, width, zone));

    if (!isMulti) {
        svg.select('.line-main').attr('d', _lineGen(newX, y)(seriesArray[0].data));
        svg.select('.area-main').attr('d', _areaGen(newX, y, height)(seriesArray[0].data));

        if (pctBandData?.length) {
            bandG.selectAll('.percentile-band').attr('d', (_, i) => _bandArea(newX, y, BANDS[i][1], BANDS[i][2])(pctBandData));
        }
    } else {
        seriesArray.forEach((s, i) => {
            svg.select(`.line-series-${i}`).attr('d', _lineGen(newX, yForSeries[i])(s.data));
        });
    }
}
