import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  SettingsAdvanced,
  SettingsCard,
  SettingsRange,
  SettingsRow,
  SettingsSegmented,
  SettingsSelect,
} from "./SettingsCard";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("@mui/material/Slider", () => {
  return function MockSlider({ value, onChange, onChangeCommitted }) {
    const ReactApi = jest.requireActual("react");
    return ReactApi.createElement("input", {
      type: "range",
      value,
      onInput: (event) => onChange(event, Number(event.currentTarget.value)),
      onMouseUp: (event) =>
        onChangeCommitted(event, Number(event.currentTarget.value)),
    });
  };
});

function renderSegmented({ initialValue, items, onChange = jest.fn() }) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  function Harness() {
    const [value, setValue] = useState(initialValue);
    return (
      <SettingsSegmented
        value={value}
        label="Display mode"
        items={items}
        onChange={(nextValue) => {
          onChange(nextValue);
          setValue(nextValue);
        }}
      />
    );
  }

  act(() => root.render(<Harness />));

  return {
    container,
    onChange,
    radios: () => [...container.querySelectorAll('[role="radio"]')],
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

function pressKey(element, key) {
  act(() => {
    element.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key })
    );
  });
}

function focus(element) {
  act(() => element.focus());
}

describe("SettingsAdvanced", () => {
  test("links each summary to its own named region", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <>
          <SettingsAdvanced label="Translation details">First</SettingsAdvanced>
          <SettingsAdvanced label="Dictionary details">Second</SettingsAdvanced>
        </>
      );
    });

    const summaries = Array.from(
      container.querySelectorAll(".MuiAccordionSummary-root")
    );
    const regions = summaries.map((summary) =>
      document.getElementById(summary.getAttribute("aria-controls"))
    );
    expect(new Set(summaries.map((summary) => summary.id)).size).toBe(2);
    expect(new Set(regions.map((region) => region.id)).size).toBe(2);
    regions.forEach((region, index) => {
      expect(region.getAttribute("role")).toBe("region");
      expect(
        document.getElementById(region.getAttribute("aria-labelledby"))
      ).toBe(summaries[index]);
    });

    act(() => summaries[0].click());
    expect(
      summaries.map((summary) => summary.getAttribute("aria-expanded"))
    ).toEqual(["true", "false"]);
    expect(regions[0].textContent).toBe("First");
    expect(regions[1].textContent).toBe("");

    act(() => root.unmount());
    container.remove();
  });

  test("mounts advanced content lazily and keeps it mounted", () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    act(() => {
      root.render(
        <SettingsAdvanced label="Details">
          <span data-testid="advanced-content">Advanced content</span>
        </SettingsAdvanced>
      );
    });

    const summary = container.querySelector(".MuiAccordionSummary-root");
    expect(
      container.querySelector('[data-testid="advanced-content"]')
    ).toBeNull();

    act(() => {
      summary.click();
    });
    expect(
      container.querySelector('[data-testid="advanced-content"]')
    ).not.toBeNull();

    act(() => {
      summary.click();
    });
    expect(
      container.querySelector('[data-testid="advanced-content"]')
    ).not.toBeNull();

    act(() => root.unmount());
  });

  test("keeps layout spacing outside the accordion and supports flat rows", () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    act(() => {
      root.render(
        <SettingsAdvanced rows className="about-override" label="Details">
          <SettingsRow label="One">Control</SettingsRow>
        </SettingsAdvanced>
      );
    });

    const shell = container.querySelector(".kt-settings-advanced-shell");
    const accordion = shell.querySelector(".kt-settings-advanced");
    expect(shell.classList.contains("about-override")).toBe(true);
    expect(accordion.classList.contains("about-override")).toBe(false);

    act(() => accordion.querySelector(".MuiAccordionSummary-root").click());
    const content = accordion.querySelector(".kt-settings-advanced__content");
    const rows = content.querySelector(".kt-settings-advanced__rows");
    expect(content.tagName).toBe("DIV");
    expect(rows.tagName).toBe("UL");
    expect(rows.children).toHaveLength(1);
    expect(rows.firstElementChild.tagName).toBe("LI");

    act(() => root.unmount());
  });
});

describe("SettingsCard", () => {
  test("uses valid list semantics for setting rows", () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    act(() => {
      root.render(
        <SettingsCard>
          <SettingsRow label="Setting">Control</SettingsRow>
        </SettingsCard>
      );
    });

    expect(container.querySelector(".kt-settings-card").tagName).toBe("UL");
    expect(container.querySelector(".kt-settings-row").tagName).toBe("LI");

    act(() => root.unmount());
  });
});

describe("SettingsRange", () => {
  test("updates its preview continuously and persists only on commit", () => {
    const onChange = jest.fn();
    const container = document.createElement("div");
    const root = createRoot(container);
    act(() => {
      root.render(
        <SettingsRange
          value={20}
          min={0}
          max={100}
          unit=" ms"
          label="Delay"
          onChange={onChange}
        />
      );
    });
    const input = container.querySelector('input[type="range"]');

    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      ).set.call(input, "30");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.querySelector("output").textContent).toBe("30 ms");
    expect(onChange).not.toHaveBeenCalled();

    act(() =>
      input.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }))
    );
    expect(onChange).toHaveBeenCalledWith(30);
    act(() => root.unmount());
  });
});

describe("SettingsSegmented", () => {
  const items = [
    { value: "first", label: "First" },
    { value: "disabled", label: "Disabled", disabled: true },
    { value: "middle", label: "Middle" },
    { value: "last", label: "Last" },
  ];

  test("exposes radio semantics with only the selected item tabbable", () => {
    const view = renderSegmented({ initialValue: "middle", items });
    const radios = view.radios();

    expect(
      containerRole(view.container, "radiogroup").getAttribute("aria-label")
    ).toBe("Display mode");
    expect(radios.map((radio) => radio.tabIndex)).toEqual([-1, -1, 0, -1]);
    expect(radios.map((radio) => radio.getAttribute("aria-checked"))).toEqual([
      "false",
      "false",
      "true",
      "false",
    ]);
    expect(radios[1].disabled).toBe(true);
    expect(radios.every((radio) => !radio.hasAttribute("aria-pressed"))).toBe(
      true
    );

    view.unmount();
  });

  test("falls back to the first enabled item when the value is unavailable", () => {
    const view = renderSegmented({ initialValue: "missing", items });

    expect(view.radios().map((radio) => radio.tabIndex)).toEqual([
      0, -1, -1, -1,
    ]);
    expect(
      view.radios().map((radio) => radio.getAttribute("aria-checked"))
    ).toEqual(["false", "false", "false", "false"]);

    view.unmount();
  });

  test.each(["ArrowRight", "ArrowDown"])(
    "%s moves forward, skips disabled items, and wraps",
    (key) => {
      const view = renderSegmented({ initialValue: "first", items });
      const first = view.radios()[0];
      focus(first);

      pressKey(first, key);
      expect(document.activeElement).toBe(view.radios()[2]);
      expect(view.radios()[2].getAttribute("aria-checked")).toBe("true");

      pressKey(view.radios()[2], key);
      expect(document.activeElement).toBe(view.radios()[3]);

      pressKey(view.radios()[3], key);
      expect(document.activeElement).toBe(view.radios()[0]);
      expect(view.onChange.mock.calls).toEqual([
        ["middle"],
        ["last"],
        ["first"],
      ]);

      view.unmount();
    }
  );

  test.each(["ArrowLeft", "ArrowUp"])(
    "%s moves backward, skips disabled items, and wraps",
    (key) => {
      const view = renderSegmented({ initialValue: "first", items });
      const first = view.radios()[0];
      focus(first);

      pressKey(first, key);
      expect(document.activeElement).toBe(view.radios()[3]);
      expect(view.radios()[3].getAttribute("aria-checked")).toBe("true");

      pressKey(view.radios()[3], key);
      expect(document.activeElement).toBe(view.radios()[2]);

      pressKey(view.radios()[2], key);
      expect(document.activeElement).toBe(view.radios()[0]);
      expect(view.onChange.mock.calls).toEqual([
        ["last"],
        ["middle"],
        ["first"],
      ]);

      view.unmount();
    }
  );

  test("Home and End select and focus the first and last enabled items", () => {
    const view = renderSegmented({ initialValue: "middle", items });

    pressKey(view.radios()[2], "End");
    expect(document.activeElement).toBe(view.radios()[3]);
    expect(view.radios()[3].tabIndex).toBe(0);

    pressKey(view.radios()[3], "Home");
    expect(document.activeElement).toBe(view.radios()[0]);
    expect(view.radios()[0].tabIndex).toBe(0);
    expect(view.onChange.mock.calls).toEqual([["last"], ["first"]]);

    view.unmount();
  });

  test("ignores unrelated keys", () => {
    const view = renderSegmented({ initialValue: "first", items });
    const first = view.radios()[0];
    focus(first);

    pressKey(first, "PageDown");
    expect(document.activeElement).toBe(first);
    expect(view.onChange).not.toHaveBeenCalled();

    view.unmount();
  });

  test("every segment renders an always-present aria-hidden checkmark glyph", () => {
    // 恒渲染（含非选中段）：选中态由 CSS max-width/opacity 插值表达，
    // 严禁 display 切换；glyph 对辅助技术隐藏，语义走 radio aria-checked。
    const view = renderSegmented({ initialValue: "middle", items });
    const radios = view.radios();
    for (const radio of radios) {
      const checkmark = radio.querySelector(
        "svg.kt-settings-segmented__checkmark"
      );
      expect(checkmark).not.toBeNull();
      expect(checkmark.getAttribute("aria-hidden")).toBe("true");
    }
    view.unmount();
  });
});

describe("SettingsSelect", () => {
  test("renders with visible label and fullWidth styling when fullWidth is true", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    act(() => {
      root.render(
        <SettingsSelect
          fullWidth
          label="Test Label"
          value="opt1"
          options={[
            { value: "opt1", label: "Option 1" },
            { value: "opt2", label: "Option 2" },
          ]}
          onChange={jest.fn()}
        />
      );
    });

    const selectRoot = container.querySelector(".kt-settings-select");
    expect(selectRoot).not.toBeNull();
    expect(selectRoot.classList.contains("kt-settings-select--full")).toBe(
      true
    );
    expect(
      selectRoot.classList.contains("kt-settings-select--with-label")
    ).toBe(true);

    const labelElement = container.querySelector("label");
    expect(labelElement).not.toBeNull();
    expect(labelElement.textContent).toBe("Test Label");

    act(() => root.unmount());
    container.remove();
  });

  test("renders compact and hiddenLabel when fullWidth is not set", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    act(() => {
      root.render(
        <SettingsSelect
          label="Hidden Test"
          value="opt1"
          options={[{ value: "opt1", label: "Option 1" }]}
          onChange={jest.fn()}
        />
      );
    });

    const selectRoot = container.querySelector(".kt-settings-select");
    expect(selectRoot).not.toBeNull();
    expect(selectRoot.classList.contains("kt-settings-select--full")).toBe(
      false
    );
    expect(
      selectRoot.classList.contains("kt-settings-select--with-label")
    ).toBe(false);

    const labelElement = container.querySelector("label");
    expect(labelElement).toBeNull();

    act(() => root.unmount());
    container.remove();
  });

  test("multiple mode renders a check glyph per option and reflects the checked state", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      act(() => {
        root.render(
          <SettingsSelect
            label="Multi"
            multiple
            value={["opt1"]}
            options={[
              { value: "opt1", label: "Option 1" },
              { value: "opt2", label: "Option 2" },
            ]}
            onChange={jest.fn()}
          />
        );
      });

      act(() =>
        container
          .querySelector(".MuiSelect-select")
          .dispatchEvent(
            new MouseEvent("mousedown", { bubbles: true, button: 0 })
          )
      );
      const menuItems = [...document.querySelectorAll(".MuiMenuItem-root")];
      expect(menuItems.length).toBe(2);
      for (const item of menuItems) {
        const box = item.querySelector("[data-checked]");
        expect(box).not.toBeNull();
        expect(box.getAttribute("aria-hidden")).toBe("true");
        expect(box.querySelector("svg")).not.toBeNull();
      }
      // 选中项勾选态随受控 value 数组，形态走分发器字形。
      expect(
        menuItems[0]
          .querySelector("[data-checked]")
          .getAttribute("data-checked")
      ).toBe("true");
      expect(
        menuItems[1]
          .querySelector("[data-checked]")
          .getAttribute("data-checked")
      ).toBe("false");
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  test("single mode keeps MenuItems free of check glyphs", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      act(() => {
        root.render(
          <SettingsSelect
            label="Single"
            value="opt1"
            options={[
              { value: "opt1", label: "Option 1" },
              { value: "opt2", label: "Option 2" },
            ]}
            onChange={jest.fn()}
          />
        );
      });

      act(() =>
        container
          .querySelector(".MuiSelect-select")
          .dispatchEvent(
            new MouseEvent("mousedown", { bubbles: true, button: 0 })
          )
      );
      const menuItems = [...document.querySelectorAll(".MuiMenuItem-root")];
      expect(menuItems.length).toBe(2);
      for (const item of menuItems) {
        expect(item.querySelector("[data-checked]")).toBeNull();
      }
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  test("multiple trigger renders JSX labels as nodes, not [object Object]", () => {
    // 契约：多选 trigger 不得把 label 字符串化。纯文本 label 的输出必须与今日
    // 逐字一致（"a, b"），JSX label 则按节点渲染，混合数组同样成立。
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      act(() => {
        root.render(
          <SettingsSelect
            label="Multi"
            multiple
            value={["opt1", "opt2"]}
            options={[
              { value: "opt1", label: <span>Option one</span> },
              { value: "opt2", label: "Option two" },
            ]}
            onChange={jest.fn()}
          />
        );
      });
      const trigger = container.querySelector(".MuiSelect-select");
      expect(trigger.textContent).toBe("Option one, Option two");
      expect(container.textContent).not.toContain("[object Object]");
      expect(trigger.querySelector("span")).not.toBeNull();
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  test("multiple trigger keeps plain text labels byte-for-byte unchanged", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      act(() => {
        root.render(
          <SettingsSelect
            label="Multi"
            multiple
            value={["opt1", "opt2"]}
            options={[
              { value: "opt1", label: "Option 1" },
              { value: "opt2", label: "Option 2" },
            ]}
            onChange={jest.fn()}
          />
        );
      });
      expect(container.querySelector(".MuiSelect-select").textContent).toBe(
        "Option 1, Option 2"
      );
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  test("multiple trigger orders labels by options order regardless of value order", () => {
    // MUI renderValue 收到的 selected 即受控 value 原序：逆序 value 会把
    // 关闭态标签染成逆序。展示序必须钉死在 options 序，未知值殿后。
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      act(() => {
        root.render(
          <SettingsSelect
            label="Multi"
            multiple
            value={["opt2", "opt1"]}
            options={[
              { value: "opt1", label: "Option 1" },
              { value: "opt2", label: "Option 2" },
            ]}
            onChange={jest.fn()}
          />
        );
      });
      expect(container.querySelector(".MuiSelect-select").textContent).toBe(
        "Option 1, Option 2"
      );
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  test("string values match numeric option values for both trigger label and check glyph", () => {
    // MUI SelectInput 对标量值走字符串化比较（DOM 侧 value 恒为字符串）：
    // 受控 value 为 "2"、选项值为 2 时，MUI 照常勾选该项。标签查找与勾选
    // 判定须共用同一规则，否则出现"勾了但标签显示原值"的口径分裂。
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const handleChange = jest.fn();
    try {
      act(() => {
        root.render(
          <SettingsSelect
            label="Multi"
            multiple
            value={["2"]}
            options={[
              { value: 1, label: "Option 1" },
              { value: 2, label: "Option 2" },
            ]}
            onChange={handleChange}
          />
        );
      });
      expect(container.querySelector(".MuiSelect-select").textContent).toBe(
        "Option 2"
      );
      act(() =>
        container
          .querySelector(".MuiSelect-select")
          .dispatchEvent(
            new MouseEvent("mousedown", { bubbles: true, button: 0 })
          )
      );
      const menuItems = [...document.querySelectorAll(".MuiMenuItem-root")];
      expect(
        menuItems[1]
          .querySelector("[data-checked]")
          .getAttribute("data-checked")
      ).toBe("true");
      // 已选项再次点击＝取消勾选：MUI 多选去重对 DOM 字符串化值走严格
      // indexOf，受控 value["2"] 与点击值 2 匹配不上，原样透传会追加
      // "2" 与 2 双条目。归一层须按 areEqualValues 判定为取消并回传 []。
      act(() => {
        menuItems[1].dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(handleChange).toHaveBeenCalledWith([]);
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  test("unselect direction removes every equal-value twin from mixed stored values", () => {
    // 取消方向对称归一：value 含 ["2", 2] 双等值条目时，点击取消 2 须经
    // areEqualValues 滤除全部等值孪生，回传 []；严格 indexOf 只移除其一
    // 会残留另一条，勾选态卡死。
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const handleChange = jest.fn();
    try {
      act(() => {
        root.render(
          <SettingsSelect
            label="Multi"
            multiple
            value={["2", 2]}
            options={[
              { value: 1, label: "Option 1" },
              { value: 2, label: "Option 2" },
            ]}
            onChange={handleChange}
          />
        );
      });
      act(() =>
        container
          .querySelector(".MuiSelect-select")
          .dispatchEvent(
            new MouseEvent("mousedown", { bubbles: true, button: 0 })
          )
      );
      const menuItems = [...document.querySelectorAll(".MuiMenuItem-root")];
      act(() => {
        menuItems[1].dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(handleChange).toHaveBeenCalledWith([]);
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  test("closed trigger renders one label per option even for mixed equal-value twins", () => {
    // 取消方向已按 areEqualValues 滤除等值孪生，展示方向同源：value 含
    // ["2", 2] 双等值条目时二者命中同一 option，关闭态标签只出一次，
    // 不重复渲染；对象值按引用比较不受影响。
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const handleChange = jest.fn();
    try {
      act(() => {
        root.render(
          <SettingsSelect
            label="Multi"
            multiple
            value={["2", 2]}
            options={[
              { value: 1, label: "Option 1" },
              { value: 2, label: "Option 2" },
            ]}
            onChange={handleChange}
          />
        );
      });
      expect(container.querySelector(".MuiSelect-select").textContent).toBe(
        "Option 2"
      );
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  test("multiple trigger drops stale object values instead of rendering empty slots", () => {
    // 未命中且值本身是对象（对象选项值变更后残留）不能作 React 子节点：
    // 空串占槽经分隔符产出悬挂逗号。展示序列在过滤阶段剔除此类残留；
    // 标量未命中仍原样透传。
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const staleObject = { id: 99 };
    try {
      act(() => {
        root.render(
          <SettingsSelect
            label="Multi"
            multiple
            value={["opt2", staleObject, "opt1"]}
            options={[
              { value: "opt1", label: "Option 1" },
              { value: "opt2", label: "Option 2" },
            ]}
            onChange={jest.fn()}
          />
        );
      });
      expect(container.querySelector(".MuiSelect-select").textContent).toBe(
        "Option 1, Option 2"
      );
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  test("caller SelectProps merge keeps multi render injection and caller keys", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      act(() => {
        root.render(
          <SettingsSelect
            label="Multi"
            multiple
            value={["opt1"]}
            options={[
              { value: "opt1", label: "Option 1" },
              { value: "opt2", label: "Option 2" },
            ]}
            onChange={jest.fn()}
            SelectProps={{
              MenuProps: { disableScrollLock: true },
              renderValue: () => "OVERRIDE",
            }}
          />
        );
      });
      // 调用方传入的 renderValue 不得覆盖多选注入（关闭态标签仍逐项渲染）；
      // MenuProps 等调用方关切键原样合流传递。
      expect(container.querySelector(".MuiSelect-select").textContent).toBe(
        "Option 1"
      );
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  test("MenuProps.disableScrollLock toggles the body scroll lock behaviorally", () => {
    // 属性合流断言证不了行为：MUI ModalManager 开菜单锁 body（inline
    // overflow hidden），传 flag 后不锁。两场景各自 createRoot——复用
    // 已卸载 root 会抛 "Cannot update an unmounted root"。
    const openAndProbe = (selectProps) => {
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      act(() => {
        root.render(
          <SettingsSelect
            label="Lock"
            value="opt1"
            options={[
              { value: "opt1", label: "Option 1" },
              { value: "opt2", label: "Option 2" },
            ]}
            onChange={jest.fn()}
            SelectProps={selectProps}
          />
        );
      });
      const combobox = container.querySelector('[role="combobox"]');
      act(() => {
        combobox.dispatchEvent(
          new MouseEvent("mousedown", { bubbles: true, button: 0 })
        );
      });
      return {
        listbox: document.querySelector('[role="listbox"]'),
        bodyOverflow: document.body.style.overflow,
        cleanup: () => {
          act(() => root.unmount());
          container.remove();
        },
      };
    };
    const first = openAndProbe(undefined);
    try {
      expect(first.listbox).not.toBeNull();
      expect(first.bodyOverflow).toBe("hidden");
    } finally {
      first.cleanup();
    }
    const second = openAndProbe({ MenuProps: { disableScrollLock: true } });
    try {
      expect(second.listbox).not.toBeNull();
      expect(second.bodyOverflow).toBe("");
    } finally {
      second.cleanup();
    }
  });

  test("entry declares listbox popup semantics with preserved aria-label", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      act(() => {
        root.render(
          <SettingsSelect
            label="Service"
            value="opt1"
            options={[
              { value: "opt1", label: "Option 1" },
              { value: "opt2", label: "Option 2" },
            ]}
            onChange={jest.fn()}
          />
        );
      });
      // 入口本体（combobox）须与下游 listbox 语义配对：aria-haspopup 由 MUI
      // Select 内建承担，aria-label 经 inputProps 链路落在入口本体。
      const combobox = container.querySelector('[role="combobox"]');
      expect(combobox).not.toBeNull();
      expect(combobox.getAttribute("aria-haspopup")).toBe("listbox");
      expect(combobox.getAttribute("aria-label")).toBe("Service");
      expect(combobox.getAttribute("aria-expanded")).toBe("false");

      act(() => {
        combobox.dispatchEvent(
          new MouseEvent("mousedown", { bubbles: true, button: 0 })
        );
      });
      const listbox = document.querySelector('[role="listbox"]');
      expect(listbox).not.toBeNull();
      // 真打开后 aria-expanded 同步翻转，aria-controls 指向在场浮层 id。
      expect(combobox.getAttribute("aria-expanded")).toBe("true");
      const controls = combobox.getAttribute("aria-controls");
      expect(controls).toBeTruthy();
      expect(document.getElementById(controls)).toBe(listbox);
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });
});

function containerRole(container, role) {
  return container.querySelector(`[role="${role}"]`);
}
