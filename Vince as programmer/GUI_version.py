import tkinter as tk
from tkinter import simpledialog, messagebox

def main():
    # Create root window
    root = tk.Tk()
    root.title("Vince's Program")
    root.geometry("400x200")
    
    # Create a label for the initial messages
    label1 = tk.Label(root, text="hello world", font=("Arial", 12))
    label1.pack(pady=10)
    
    label2 = tk.Label(root, text="This is Vince here!", font=("Arial", 12))
    label2.pack(pady=10)
    
    # Ask for name
    name = simpledialog.askstring("Input", "Enter your name:")
    
    if name:
        # Show the result
        messagebox.showinfo("Result", f"Fuck you, {name}!")
    
    root.destroy()

if __name__ == "__main__":
    main()
