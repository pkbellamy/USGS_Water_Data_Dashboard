import * as d3 from 'd3';
import { QUALIFIER_CODES, getParamName, getParamUnit } from '../constants.js';
import { buildPercentileBandData, validReadings, classifyCondition, CONDITION_DISPLAY } from '../utils/stats.js';
import { escapeHtml } from '../utils/format.js';
import { toClock, fromClock, toMonthDay, zoneLabel } from '../utils/timezone.js';
const MIN_CHART_ZOOM = 1;
const MAX_CHART_ZOOM = 10;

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

const _fmtClock = d3.utcFormat('%b %d, %Y %I:%M %p');
const _fmtDay   = d3.utcFormat('%m/%d');

/** A reading's time on the gage's clock, e.g. "Jul 04, 2026 02:15 PM CDT", as escaped HTML. */
function _fmtDate(date, zone) {
    return `${_fmtClock(toClock(date, zone))} ${escapeHtml(zoneLabel(date, zone))}`;
}

/**
 * Bottom axis with ticks at round times on the gage's clock. d3's own time scale would
 * place and label them in the viewer's time zone.
 */
function _xAxis(x, width, zone) {
    const clock = d3.scaleUtc().domain(x.domain().map(d => toClock(d, zone)));
    return d3.axisBottom(x)
        .tickValues(clock.ticks(width > 600 ? 8 : 5).map(t => fromClock(t, zone)))
        .tickFormat(d => _fmtDay(toClock(d, zone)));
}

/** Axis title naming the time zone in use, e.g. "Date (CST/CDT)". */
function _dateAxisLabel(x, zone) {
    return `Date (${[...new Set(x.domain().map(d => zoneLabel(d, zone)))].join('/')})`;
}

// ── Zoom controls ─────────────────────────────────────────────────────────────

export function zoomIn() {
    if (_zoom) d3.select('#chart svg').transition().call(_zoom.scaleBy, 1.5);
}

export function zoomOut() {
    if (_zoom) d3.select('#chart svg').transition().call(_zoom.scaleBy, 0.75);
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

                tooltip.style('opacity', 1)
                    .html(`
                        <div class="tooltip-date">${_fmtDate(d.date, s.zone)}</div>
                        <div class="tooltip-value">${missing ? 'No reading' : `${d.value.toFixed(2)} ${getParamUnit(s.parameterCode)}`}</div>
                        ${qualText ? `<div class="tooltip-qualifier">${qualText}</div>` : ''}
                        ${pctText}`)
                    .style('left', (pageX + 15) + 'px')
                    .style('top',  (pageY - 15) + 'px');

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

                tooltip.style('opacity', 1)
                    .html(`<div class="tooltip-date">${_fmtDate(headerDate, zone)}</div>${rows.join('')}`)
                    .style('left', (pageX + 15) + 'px')
                    .style('top',  (pageY - 15) + 'px');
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

    // Compute available chart height from the container minus all visible siblings.
    // The legend is display:none at first render, so reserve space for it to avoid overlap.
    const chartContainerEl = container.parentElement;
    let siblingsH = 0;
    for (const child of chartContainerEl.children) {
        if (child !== container) siblingsH += child.offsetHeight;
    }
    // legend.offsetHeight excludes its margin-top (16px); account for it explicitly.
    // When legend is hidden its offsetHeight is 0, so reserve the full height + margin.
    const legendEl = document.getElementById('legend');
    const legendVisible = legendEl && legendEl.offsetHeight > 0;
    const legendReserve  = legendVisible ? 0  : 76; // hidden: reserve height+margin
    const legendMargin   = legendVisible ? 16 : 0;  // visible: add the margin-top gap
    const containerPadding = 26; // 12px top + 14px bottom (.chart-container padding)
    const availH = Math.max(
        chartContainerEl.clientHeight - siblingsH - legendMargin - containerPadding - legendReserve,
        220
    );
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

    // ── Percentile band data (single-series only) ─────────────────────────────
    let pctBandData = null;
    let pctHasGaps  = false;
    if (!isMulti && currentPercentileData && currentPercentileData !== 'error' && currentPercentileData !== false) {
        const [xStart, xEnd] = x.domain(); // x domain = [new Date(minT), new Date(maxT)]
        ({ data: pctBandData, hasGaps: pctHasGaps } = buildPercentileBandData(xStart, xEnd, currentPercentileData, zone));
    }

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

    // ── Percentile bands ──────────────────────────────────────────────────────
    if (pctBandData?.length && showBands) {
        const bandArea = d3.area().x(d => x(d.date)).curve(d3.curveMonotoneX);
        // Outer bands: P10–P25 and P75–P90
        bandG.append('path').datum(pctBandData).attr('class', 'percentile-band pct-outer')
            .attr('d', bandArea.y0(d => y(d.P10)).y1(d => y(d.P25)));
        bandG.append('path').datum(pctBandData).attr('class', 'percentile-band pct-outer')
            .attr('d', bandArea.y0(d => y(d.P75)).y1(d => y(d.P90)));
        // Normal range: P25–P75
        bandG.append('path').datum(pctBandData).attr('class', 'percentile-band pct-normal')
            .attr('d', bandArea.y0(d => y(d.P25)).y1(d => y(d.P75)));

        if (pctHasGaps) {
            svg.append('text')
                .attr('class', 'pct-gap-notice')
                .attr('x', width)
                .attr('y', height + margin.bottom - 2)
                .attr('text-anchor', 'end')
                .text('* Percentile band incomplete — historical data unavailable for some dates');
        }
    }

    // ── Draw series ───────────────────────────────────────────────────────────
    _drawSeries(dataG, seriesArray, x, yForSeries, height, isMulti);

    // ── Statistical reference lines (single-series, showStats checked) ────────
    if (!isMulti && showStats) {
        const vals   = validReadings(seriesArray[0].data).map(d => d.value);
        const mean   = d3.mean(vals);
        const minVal = d3.min(vals);
        const maxVal = d3.max(vals);

        [[mean, '#2d5016'], [minVal, '#c33'], [maxVal, '#c33']].forEach(([v, color]) => {
            svg.append('line').attr('class', 'stats-line')
                .attr('x1', 0).attr('x2', width)
                .attr('y1', y(v)).attr('y2', y(v))
                .attr('stroke', color);
        });

        _updateLegend(mean, minVal, maxVal, seriesArray[0].parameterCode, currentPercentileData, showBands);
    }

    // ── Multi-series legend ───────────────────────────────────────────────────
    if (isMulti) {
        const legend = document.getElementById('legend');
        legend.innerHTML = seriesArray.map(s => `
            <div class="legend-item">
                <div class="legend-color" style="background:${s.color};"></div>
                <span>${escapeHtml(s.siteName)} — ${escapeHtml(getParamName(s.parameterCode))}</span>
            </div>`).join('');
        legend.style.display = 'flex';
    }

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
        seriesArray, currentPercentileData, x, y, yRight, yForSeries,
        svg, dataG, bandG, pctBandData, pctHasGaps,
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
        const bandArea = d3.area().x(d => _currentX(d.date)).curve(d3.curveMonotoneX);
        bandG.append('path').datum(pctBandData).attr('class', 'percentile-band pct-outer')
            .attr('d', bandArea.y0(d => y(d.P10)).y1(d => y(d.P25)));
        bandG.append('path').datum(pctBandData).attr('class', 'percentile-band pct-outer')
            .attr('d', bandArea.y0(d => y(d.P75)).y1(d => y(d.P90)));
        bandG.append('path').datum(pctBandData).attr('class', 'percentile-band pct-normal')
            .attr('d', bandArea.y0(d => y(d.P25)).y1(d => y(d.P75)));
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
        const vals   = validReadings(seriesArray[0].data).map(d => d.value);
        const mean   = d3.mean(vals);
        const minVal = d3.min(vals);
        const maxVal = d3.max(vals);
        [[mean, '#2d5016'], [minVal, '#c33'], [maxVal, '#c33']].forEach(([v, color]) => {
            svg.append('line').attr('class', 'stats-line')
                .attr('x1', 0).attr('x2', width)
                .attr('y1', y(v)).attr('y2', y(v)).attr('stroke', color);
        });
        _updateLegend(mean, minVal, maxVal, seriesArray[0].parameterCode, currentPercentileData, showBands);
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

// ── Legend renderer (single-series only) ─────────────────────────────────────

/**
 * Update the #legend element for a single-series chart.
 * Called only from within renderChart / updateChartOverlays when showStats is true.
 * Moved here from stats.js (W5-E) to eliminate the peer-module import.
 */
function _updateLegend(mean, min, max, paramCode, currentPercentileData, showBands = false) {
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
            const zBand  = d3.area().x(d => newX(d.date)).curve(d3.curveMonotoneX);
            const outers = bandG.selectAll('.pct-outer').nodes();
            if (outers[0]) d3.select(outers[0]).attr('d', zBand.y0(d => y(d.P10)).y1(d => y(d.P25))(pctBandData));
            if (outers[1]) d3.select(outers[1]).attr('d', zBand.y0(d => y(d.P75)).y1(d => y(d.P90))(pctBandData));
            bandG.select('.pct-normal').attr('d', zBand.y0(d => y(d.P25)).y1(d => y(d.P75))(pctBandData));
        }
    } else {
        seriesArray.forEach((s, i) => {
            svg.select(`.line-series-${i}`).attr('d', _lineGen(newX, yForSeries[i])(s.data));
        });
    }
}
