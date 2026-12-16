import { Alert } from "react-native";

/**
 * Asks before a saved record is changed. Same short question for every role (owner, manager,
 * cashier, seller and so on); there is no bypass.
 */
export function confirmChange(what: string): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      "Save changes?",
      `This changes a saved ${what}.`,
      [
        { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
        { text: "Save changes", onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}
