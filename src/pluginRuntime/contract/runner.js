/** 逐条跑契约用例，返回 [{ name, error? }]；比较用 JSON，两种引擎口径一致 */
async function runContract(skip) {
    var results = [];
    var show = v => (v === undefined ? 'undefined' : JSON.stringify(v));
    var t = {
        equal: (actual, expected, note) => {
            if (show(actual) !== show(expected))
                throw new Error(
                    `${note ? note + '：' : ''}期望 ${show(
                        expected,
                    )}，实际 ${show(actual)}`,
                );
        },
    };
    contractHost.init();
    for (var name of Object.keys(contractCases)) {
        if (name.startsWith(skip)) continue;
        try {
            await contractCases[name](t);
            results.push({ name });
        } catch (e) {
            results.push({ name, error: String((e && e.message) || e) });
        }
    }
    return results;
}
