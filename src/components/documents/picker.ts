export interface PickerToken {
  accessToken: string;
  developerKey: string;
  appId: string;
}

interface PickerData {
  action: string;
  docs?: { id: string }[];
}
interface PickerBuilderLike {
  addView(v: unknown): PickerBuilderLike;
  enableFeature(f: unknown): PickerBuilderLike;
  setOAuthToken(t: string): PickerBuilderLike;
  setDeveloperKey(k: string): PickerBuilderLike;
  setAppId(a: string): PickerBuilderLike;
  setCallback(cb: (d: PickerData) => void): PickerBuilderLike;
  build(): { setVisible(v: boolean): void };
}
interface DocsViewLike {
  setMimeTypes(m: string): DocsViewLike;
  setFileIds(ids: string): DocsViewLike;
}
interface GoogleLike {
  picker: {
    PickerBuilder: new () => PickerBuilderLike;
    DocsView: new (viewId: unknown) => DocsViewLike;
    ViewId: { DOCUMENTS: unknown };
    Feature: { MULTISELECT_ENABLED: unknown };
    Action: { PICKED: string };
  };
}
type W = { gapi?: { load(name: string, cb: unknown): void }; google?: GoogleLike };

let loading: Promise<void> | null = null;

function loadPicker(): Promise<void> {
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://apis.google.com/js/api.js";
    s.async = true;
    const fail = () => {
      loading = null;
      s.remove();
      reject(new Error("Could not load Google Picker"));
    };
    const timer = setTimeout(fail, 15_000);
    s.onload = () => {
      const gapi = (window as unknown as W).gapi;
      if (!gapi) return (clearTimeout(timer), fail());
      gapi.load("picker", {
        callback: () => (clearTimeout(timer), resolve()),
        onerror: () => (clearTimeout(timer), fail()),
      });
    };
    s.onerror = () => (clearTimeout(timer), fail());
    document.head.appendChild(s);
  });
  return loading;
}

export async function openPicker(opts: {
  token: PickerToken;
  fileId?: string;
  onPicked: (fileIds: string[]) => void;
}): Promise<void> {
  await loadPicker();
  const g = (window as unknown as W).google!.picker;
  const view = new g.DocsView(g.ViewId.DOCUMENTS).setMimeTypes("application/vnd.google-apps.document,application/vnd.google-apps.spreadsheet");
  if (opts.fileId) view.setFileIds(opts.fileId);
  const picker = new g.PickerBuilder()
    .addView(view)
    .enableFeature(g.Feature.MULTISELECT_ENABLED)
    .setOAuthToken(opts.token.accessToken)
    .setDeveloperKey(opts.token.developerKey)
    .setAppId(opts.token.appId)
    .setCallback((d) => {
      if (d.action === g.Action.PICKED && d.docs?.length) opts.onPicked(d.docs.map((x) => x.id));
    })
    .build();
  picker.setVisible(true);
}
