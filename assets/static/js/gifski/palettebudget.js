export function selectframes(choices, budget) {
    const smallest = choices.map(options=>options[0]);
    const largest = choices.map(options=>options.at(-1));
    const bytes = frames=>frames.reduce((sum, option)=>sum + option.size, 0);
    if (bytes(smallest) > budget) return null;
    if (bytes(largest) <= budget) return largest;

    let selected = smallest;
    let low = 0;
    let high = smallest.reduce((highest, option)=>Math.max(highest, option.error), 0);
    for (let iteration = 0; iteration < 24; iteration += 1) {
        const rate = (low + high) / 2;
        const selection = choices.map(options=>options.reduce((first, second)=>
            second.error + rate * second.size < first.error + rate * first.size ? second : first
        ));
        if (bytes(selection) > budget) low = rate;
        else {
            selected = selection;
            high = rate;
        }
    }

    let available = budget - bytes(selected);
    while (available > 0) {
        let best = null;
        let bestindex = 0;
        let bestrate = 0;
        choices.forEach((options, index)=>{
            const current = selected[index];
            for (const option of options) {
                const extra = option.size - current.size;
                if (extra <= 0 || extra > available) continue;
                const rate = (current.error - option.error) / extra;
                if (rate <= bestrate) continue;
                best = option;
                bestindex = index;
                bestrate = rate;
            }
        });
        if (!best) break;
        available -= best.size - selected[bestindex].size;
        selected[bestindex] = best;
    }
    return selected;
}
